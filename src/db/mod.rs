use sqlx::{Column, Pool, Row};
use std::sync::Arc;

pub mod models;

pub use models::*;

#[derive(Debug, Clone)]
pub enum SqlValue {
    Null,
    String(String),
    Integer(i64),
    Float(f64),
    Bool(bool),
    Bytes(Vec<u8>),
}

pub struct SqlxDatabase {
    pool: Pool<sqlx::Any>,
}

impl SqlxDatabase {
    pub async fn connect(url: &str, pool_size: u32) -> crate::Result<Self> {
        let pool = sqlx::any::AnyPoolOptions::new()
            .max_connections(pool_size)
            .connect(url)
            .await?;

        Ok(Self { pool })
    }

    pub fn pool(&self) -> &Pool<sqlx::Any> {
        &self.pool
    }
}

#[derive(Clone)]
pub enum DatabaseRef {
    Sqlx(Arc<SqlxDatabase>),
}

impl DatabaseRef {
    pub async fn query_one<T>(&self, sql: &str, params: Vec<SqlValue>) -> crate::Result<Option<T>>
    where
        T: serde::de::DeserializeOwned + Send,
    {
        match self {
            DatabaseRef::Sqlx(db) => {
                let mut query = sqlx::query(sql);
                for param in &params {
                    query = bind_value(query, param);
                }

                let row = query.fetch_optional(&db.pool).await?;

                match row {
                    Some(row) => {
                        let json = row_to_json(&row)?;
                        let value = serde_json::from_value(json)?;
                        Ok(Some(value))
                    }
                    None => Ok(None),
                }
            }
        }
    }

    pub async fn query_many<T>(&self, sql: &str, params: Vec<SqlValue>) -> crate::Result<Vec<T>>
    where
        T: serde::de::DeserializeOwned + Send,
    {
        match self {
            DatabaseRef::Sqlx(db) => {
                let mut query = sqlx::query(sql);
                for param in &params {
                    query = bind_value(query, param);
                }

                let rows = query.fetch_all(&db.pool).await?;
                let mut results = Vec::with_capacity(rows.len());

                for row in rows {
                    let json = row_to_json(&row)?;
                    let value = serde_json::from_value(json)?;
                    results.push(value);
                }

                Ok(results)
            }
        }
    }

    pub async fn execute(&self, sql: &str, params: Vec<SqlValue>) -> crate::Result<u64> {
        match self {
            DatabaseRef::Sqlx(db) => {
                let mut query = sqlx::query(sql);
                for param in &params {
                    query = bind_value(query, param);
                }

                let result = query.execute(&db.pool).await?;
                Ok(result.rows_affected())
            }
        }
    }
}

fn bind_value<'a>(
    query: sqlx::query::Query<'a, sqlx::Any, sqlx::any::AnyArguments<'a>>,
    value: &'a SqlValue,
) -> sqlx::query::Query<'a, sqlx::Any, sqlx::any::AnyArguments<'a>> {
    match value {
        SqlValue::Null => query.bind(None::<String>),
        SqlValue::String(s) => query.bind(s),
        SqlValue::Integer(i) => query.bind(*i),
        SqlValue::Float(f) => query.bind(*f),
        SqlValue::Bool(b) => query.bind(*b),
        SqlValue::Bytes(b) => query.bind(b.as_slice()),
    }
}

fn row_to_json(row: &sqlx::any::AnyRow) -> crate::Result<serde_json::Value> {
    use serde_json::Map;
    let mut map = Map::new();

    for (i, column) in row.columns().iter().enumerate() {
        let name = column.name();
        let value: serde_json::Value = if let Ok(v) = row.try_get::<String, _>(i) {
            serde_json::Value::String(v)
        } else if let Ok(v) = row.try_get::<i64, _>(i) {
            serde_json::Value::Number(v.into())
        } else if let Ok(v) = row.try_get::<f64, _>(i) {
            serde_json::Number::from_f64(v)
                .map(serde_json::Value::Number)
                .unwrap_or(serde_json::Value::Null)
        } else if let Ok(v) = row.try_get::<bool, _>(i) {
            serde_json::Value::Bool(v)
        } else if let Ok(v) = row.try_get::<Vec<u8>, _>(i) {
            serde_json::Value::String(hex::encode(&v))
        } else {
            serde_json::Value::Null
        };
        map.insert(name.to_string(), value);
    }

    Ok(serde_json::Value::Object(map))
}

pub async fn create_database(config: &crate::config::DatabaseConfig) -> crate::Result<DatabaseRef> {
    let url = if config.driver == "sqlite" {
        let path = config
            .sqlite
            .as_ref()
            .map(|c| c.path.clone())
            .unwrap_or_else(|| std::path::PathBuf::from("data.db"));
        format!("sqlite://{}", path.display())
    } else {
        return Err(crate::Error::Config(format!(
            "Unsupported database driver: {}",
            config.driver
        )));
    };

    let db = SqlxDatabase::connect(&url, config.pool_size).await?;
    Ok(DatabaseRef::Sqlx(Arc::new(db)))
}
