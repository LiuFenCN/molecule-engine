use sqlx::Pool;

const MIGRATIONS: &[&str] = &[
    // Migration 001: Initial schema
    r#"
    CREATE TABLE IF NOT EXISTS contents (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        content_type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        metadata TEXT DEFAULT '{}',
        published BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_contents_slug ON contents(slug);
    CREATE INDEX IF NOT EXISTS idx_contents_type ON contents(content_type);
    CREATE INDEX IF NOT EXISTS idx_contents_published ON contents(published);

    CREATE TABLE IF NOT EXISTS media (
        id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INTEGER DEFAULT 0,
        alt_text TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        version INTEGER UNIQUE NOT NULL,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    INSERT INTO migrations (version) VALUES (1);
    "#,
];

pub async fn run_migrations(pool: &Pool<sqlx::Any>) -> crate::Result<()> {
    // Create migrations table if not exists
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS migrations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            version INTEGER UNIQUE NOT NULL,
            applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
        "#,
    )
    .execute(pool)
    .await?;

    // Get current version
    let current_version: i32 = sqlx::query_scalar("SELECT COALESCE(MAX(version), 0) FROM migrations")
        .fetch_one(pool)
        .await
        .unwrap_or(0);

    tracing::info!("Current database version: {}", current_version);

    // Apply pending migrations
    for (i, migration) in MIGRATIONS.iter().enumerate() {
        let version = (i + 1) as i32;
        if version > current_version {
            tracing::info!("Applying migration {}...", version);

            let mut tx = pool.begin().await?;

            // Execute migration
            sqlx::query(migration).execute(&mut *tx).await?;

            // Record migration
            sqlx::query("INSERT INTO migrations (version) VALUES (?)")
                .bind(version)
                .execute(&mut *tx)
                .await?;

            tx.commit().await?;

            tracing::info!("Migration {} applied successfully", version);
        }
    }

    tracing::info!("Database migrations complete");
    Ok(())
}
