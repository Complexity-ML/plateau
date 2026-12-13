// Connecteur Minecraft de Plateau. Réseau interne seulement : Plateau l'appelle avec un jeton partagé.
// POST /call {serveur:{hote,port,nom}, operation, champs} → résultat JSON.
// Un bot par (hôte, port, nom), créé au premier appel et gardé connecté.
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import mineflayer from "mineflayer";
import pathfinderModule from "mineflayer-pathfinder";
import { Vec3 } from "vec3";

const { pathfinder, Movements, goals } = pathfinderModule;
const PORT = Number(process.env.PORT ?? 8095);
const TOKEN = process.env.PLATEAU_MINECRAFT_TOKEN ?? "";
const VERSION = process.env.MINECRAFT_VERSION ?? "26.2";
if (TOKEN.length < 16) { console.error("PLATEAU_MINECRAFT_TOKEN (16 caractères ou plus) est requis"); process.exit(1); }

class Failure extends Error {}
const bots = new Map();

function key(s) { return `${s.hote}:${s.port}:${s.nom}`; }

/** Bot connecté pour ce serveur (créé si besoin), prêt à jouer. */
async function botFor(s) {
  const k = key(s);
  const known = bots.get(k);
  if (known?.ready) return known.bot;
  if (known?.pending) return known.pending;
  const bot = mineflayer.createBot({ host: s.hote, port: s.port, username: s.nom, auth: "offline", version: VERSION });
  bot.loadPlugin(pathfinder);
  const entry = { bot, ready: false };
  entry.pending = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { bot.quit(); reject(new Failure("Le serveur Minecraft ne répond pas (30 s)")); }, 30_000);
    bot.once("spawn", () => {
      clearTimeout(timer);
      const moves = new Movements(bot);
      moves.canDig = true;
      moves.allow1by1towers = false;
      bot.pathfinder.setMovements(moves);
      entry.ready = true;
      resolve(bot);
    });
    bot.once("kicked", (reason) => { clearTimeout(timer); reject(new Failure("Refusé par le serveur : " + JSON.stringify(reason).slice(0, 200))); });
    bot.once("error", (e) => { clearTimeout(timer); reject(new Failure(`serveur Minecraft ${s.hote}:${s.port} injoignable (${e.code ?? e.message})`)); });
  });
  entry.pending.catch(() => bots.delete(k));
  bot.on("end", () => bots.delete(k));
  bots.set(k, entry);
  return entry.pending;
}

function within(promise, ms, label) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Failure(label)), ms); })]).finally(() => clearTimeout(timer));
}

function num(args, k, min = -30_000_000, max = 30_000_000) {
  const v = Number(args[k]);
  if (!Number.isFinite(v) || v < min || v > max) throw new Failure(`Champ « ${k} » : nombre attendu`);
  return v;
}
function text(args, k) {
  const v = args[k];
  if (typeof v !== "string" || !v.trim()) throw new Failure(`Champ « ${k} » manquant`);
  return v.trim();
}
/** « chêne », « oak_log » ou « minecraft:oak_log » → identifiant Minecraft. */
function itemName(raw) { return raw.toLowerCase().replace(/^minecraft:/, "").trim().replace(/\s+/g, "_"); }

function pos(p) { return { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }; }

function observe(bot) {
  const me = bot.entity.position;
  const inventory = new Map();
  for (const i of bot.inventory.items()) inventory.set(i.name, (inventory.get(i.name) ?? 0) + i.count);
  const players = Object.values(bot.players).filter((p) => p.entity && p.username !== bot.username)
    .map((p) => ({ nom: p.username, distance: Math.round(p.entity.position.distanceTo(me)) }));
  const nearby = new Map();
  for (const p of bot.findBlocks({ matching: (b) => b && b.name !== "air" && /log|ore|crafting_table|chest|furnace/.test(b.name), maxDistance: 16, count: 400 })) {
    const name = bot.blockAt(p)?.name;
    if (name) nearby.set(name, (nearby.get(name) ?? 0) + 1);
  }
  const hostile = Object.values(bot.entities).filter((e) => e.type === "hostile" && e.position.distanceTo(me) < 16)
    .map((e) => ({ type: e.name, distance: Math.round(e.position.distanceTo(me)) }));
  return {
    position: pos(me), vie: bot.health, faim: bot.food, dimension: bot.game.dimension,
    inventaire: [...inventory].map(([objet, nombre]) => ({ objet, nombre })),
    joueurs: players, blocs_proches: Object.fromEntries(nearby), dangers: hostile,
  };
}

async function goTo(bot, goal, ms) {
  try { await within(bot.pathfinder.goto(goal), ms, "Trajet trop long"); }
  catch (e) { bot.pathfinder.stop(); throw e instanceof Failure ? e : new Failure("Chemin impossible : " + e.message); }
}

async function mine(bot, args) {
  const name = itemName(text(args, "bloc"));
  const wanted = args.nombre === undefined || args.nombre === "" ? 1 : num(args, "nombre", 1, 16);
  const type = bot.registry.blocksByName[name];
  if (!type) throw new Failure(`Bloc inconnu : ${name}`);
  let done = 0;
  for (let i = 0; i < wanted; i++) {
    const at = bot.findBlock({ matching: type.id, maxDistance: 32 });
    if (!at) break;
    await goTo(bot, new goals.GoalLookAtBlock(at.position, bot.world), 45_000);
    const tool = bot.pathfinder.bestHarvestTool(at);
    if (tool) await bot.equip(tool, "hand");
    if (!at.canHarvest(bot.heldItem?.type ?? null)) throw new Failure(`Aucun outil adapté pour ${name}`);
    await within(bot.dig(at), 30_000, "Minage trop long");
    done++;
  }
  if (!done) throw new Failure(`Aucun bloc ${name} à moins de 32 blocs`);
  await new Promise((r) => setTimeout(r, 800)); // ramassage des objets tombés
  return { mine: done, bloc: name, position: pos(bot.entity.position) };
}

async function craft(bot, args) {
  const name = itemName(text(args, "objet"));
  const count = args.nombre === undefined || args.nombre === "" ? 1 : num(args, "nombre", 1, 64);
  const item = bot.registry.itemsByName[name];
  if (!item) throw new Failure(`Objet inconnu : ${name}`);
  const table = bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 32 });
  let recipe = bot.recipesFor(item.id, null, 1, null)[0];
  if (!recipe && table) {
    await goTo(bot, new goals.GoalNear(table.position.x, table.position.y, table.position.z, 2), 30_000);
    recipe = bot.recipesFor(item.id, null, 1, table)[0];
  }
  if (!recipe) {
    const any = bot.recipesAll(item.id, null, true)[0];
    if (any?.requiresTable && !table) throw new Failure(`Il faut un établi à moins de 32 blocs pour fabriquer ${name}`);
    throw new Failure(`Ingrédients manquants pour ${name}`);
  }
  const times = Math.ceil(count / recipe.result.count);
  await within(bot.craft(recipe, times, recipe.requiresTable ? table : null), 30_000, "Fabrication trop longue");
  return { fabrique: times * recipe.result.count, objet: name };
}

/** Ennemi à moins de `range` blocs, s'il y en a un. */
function threat(bot, range = 8) {
  const me = bot.entity.position;
  return Object.values(bot.entities)
    .filter((e) => e.type === "hostile" && e.position.distanceTo(me) < range)
    .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0];
}

/** Garde : une action qui bouge le bot s'arrête dès qu'un ennemi approche (point d'arrêt). */
async function guarded(bot, work) {
  const near = threat(bot);
  if (near) throw new Failure(`Danger : ${near.name} à ${Math.round(near.position.distanceTo(bot.entity.position))} blocs, action refusée`);
  let seen;
  const watch = setInterval(() => {
    const t = threat(bot);
    if (t && !seen) { seen = t; bot.pathfinder.stop(); bot.clearControlStates(); bot.stopDigging?.(); }
  }, 300);
  try { return await work(); }
  catch (e) { if (!seen) throw e; }
  finally { clearInterval(watch); }
  throw new Failure(`Danger : ${seen.name} approche, action arrêtée`);
}

async function run(bot, op, args) {
  if (["goto", "mine", "craft"].includes(op)) return guarded(bot, () => act(bot, op, args));
  return act(bot, op, args);
}

async function act(bot, op, args) {
  switch (op) {
    case "observe": return observe(bot);
    case "goto": {
      const x = num(args, "x"), y = num(args, "y", -64, 320), z = num(args, "z");
      await goTo(bot, new goals.GoalNear(x, y, z, 1), 90_000);
      return { arrive: true, position: pos(bot.entity.position) };
    }
    case "mine": return mine(bot, args);
    case "craft": return craft(bot, args);
    case "chat": { const m = text(args, "message").slice(0, 240); bot.chat(m); return { envoye: true }; }
    case "stop":
      bot.pathfinder.stop(); bot.clearControlStates(); bot.stopDigging?.();
      return { arrete: true, position: pos(bot.entity.position) };
    default: throw new Failure("Opération inconnue");
  }
}

function authorized(req) {
  const given = Buffer.from((req.headers.authorization ?? "").replace(/^Bearer /, ""));
  const expected = Buffer.from(TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function server(s) {
  if (!s || typeof s !== "object") throw new Failure("Serveur manquant");
  const hote = String(s.hote ?? "").trim(), nom = String(s.nom ?? "").trim(), port = Number(s.port ?? 25565);
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(hote)) throw new Failure("Adresse du serveur invalide");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Failure("Port invalide");
  if (!/^[A-Za-z0-9_]{3,16}$/.test(nom)) throw new Failure("Nom du bot : 3 à 16 lettres, chiffres ou _");
  return { hote, port, nom };
}

export const app = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true, bots: bots.size });
  if (req.method !== "POST" || req.url !== "/call") return send(res, 404, { erreur: "Introuvable" });
  if (!authorized(req)) return send(res, 401, { erreur: "Jeton refusé" });
  let body = "";
  for await (const chunk of req) { body += chunk; if (body.length > 64_000) return send(res, 413, { erreur: "Trop volumineux" }); }
  try {
    const { serveur, operation, champs } = JSON.parse(body || "{}");
    const s = server(serveur);
    const bot = await botFor(s);
    send(res, 200, await run(bot, String(operation), champs && typeof champs === "object" ? champs : {}));
  } catch (e) {
    send(res, e instanceof Failure || e instanceof SyntaxError ? 400 : 500, { erreur: e.message });
  }
});

if (process.argv[1]?.endsWith("server.mjs")) {
  app.listen(PORT, "0.0.0.0", () => console.log(`Connecteur Minecraft prêt sur le port ${PORT} (Minecraft ${VERSION})`));
}
