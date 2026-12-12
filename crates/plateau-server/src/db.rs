use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::postgres::PgPoolOptions;
use sqlx::{PgPool, Row};
use uuid::Uuid;

pub async fn connect(url: &str) -> anyhow::Result<PgPool> {
    let pool = PgPoolOptions::new().max_connections(10).connect(url).await?;
    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    pub created_at: DateTime<Utc>,
}

fn project_from_row(r: sqlx::postgres::PgRow) -> Result<Project, sqlx::Error> {
    Ok(Project { id: r.try_get("id")?, name: r.try_get("name")?, created_at: r.try_get("created_at")? })
}

pub async fn list_projects(db: &PgPool) -> Result<Vec<Project>, sqlx::Error> {
    sqlx::query("SELECT id, name, created_at FROM projects ORDER BY created_at")
        .fetch_all(db)
        .await?
        .into_iter()
        .map(project_from_row)
        .collect()
}

pub async fn get_project(db: &PgPool, id: Uuid) -> Result<Option<Project>, sqlx::Error> {
    sqlx::query("SELECT id, name, created_at FROM projects WHERE id = $1")
        .bind(id)
        .fetch_optional(db)
        .await?
        .map(project_from_row)
        .transpose()
}

pub async fn create_project(db: &PgPool, name: &str) -> Result<Project, sqlx::Error> {
    let r = sqlx::query("INSERT INTO projects (id, name) VALUES ($1, $2) RETURNING id, name, created_at")
        .bind(Uuid::new_v4())
        .bind(name)
        .fetch_one(db)
        .await?;
    project_from_row(r)
}

pub async fn load_doc(db: &PgPool, project: Uuid) -> Result<Option<Vec<u8>>, sqlx::Error> {
    let row = sqlx::query("SELECT state FROM canvas_docs WHERE project_id = $1")
        .bind(project)
        .fetch_optional(db)
        .await?;
    row.map(|r| r.try_get("state")).transpose()
}

pub async fn save_doc(db: &PgPool, project: Uuid, state: &[u8]) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO canvas_docs (project_id, state, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (project_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()",
    )
    .bind(project)
    .bind(state)
    .execute(db)
    .await?;
    Ok(())
}
