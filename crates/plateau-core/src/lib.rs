//! Cœur de Plateau : le catalogue des cartes, les fils typés et l'estimation de coût.
//!
//! Ce crate est la seule source de vérité sur ce qu'est une carte. Le serveur l'expose
//! en JSON (`/api/catalog`) et les types sont exportés vers TypeScript avec `ts-rs`
//! (`cargo test -p plateau-core` régénère `web/src/types/generated`).

pub mod canvas;
pub mod catalog;
pub mod cost;
pub mod wires;

pub use canvas::{Canvas, CardInstance, Wire, Zone};
pub use catalog::{catalog, CardFamily, CardKind, ConfigField, ConfigFieldKind, PortSpec};
pub use cost::{estimate, CostEstimate, CostModel};
pub use wires::{check_wire, PortType, WireCheck};
