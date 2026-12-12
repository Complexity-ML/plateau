//! Serveur Plateau : API HTTP (Axum), synchronisation Yjs du canevas, persistance Postgres.

mod api;
mod db;
mod engine;
mod rooms;
mod snapshot;

use std::net::SocketAddr;
use std::sync::Arc;

use anyhow::Context;
use axum::Router;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;

#[derive(Clone)]
pub struct AppState {
    pub db: sqlx::PgPool,
    pub rooms: Arc<rooms::Rooms>,
    pub engine: Arc<engine::Engine>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "plateau_server=info,tower_http=info".into()))
        .init();

    let database_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://plateau:plateau@localhost:5432/plateau".into());
    let addr: SocketAddr = std::env::var("PLATEAU_ADDR").unwrap_or_else(|_| "0.0.0.0:8080".into()).parse()?;

    let db = db::connect(&database_url).await.context("connexion à Postgres")?;
    let rooms = Arc::new(rooms::Rooms::new(db.clone()));
    let engine = Arc::new(engine::Engine::default());
    engine.spawn(db.clone(), rooms.clone());
    let state = AppState { db, rooms, engine };

    let mut app = Router::new()
        .merge(api::router())
        .with_state(state)
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::permissive());

    // En production (image Docker), le serveur sert aussi le front compilé.
    if let Ok(dir) = std::env::var("PLATEAU_WEB_DIR") {
        let index = format!("{dir}/index.html");
        app = app.fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(index)));
    }

    tracing::info!("Plateau écoute sur http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).with_graceful_shutdown(shutdown()).await?;
    Ok(())
}

async fn shutdown() {
    let _ = tokio::signal::ctrl_c().await;
}
