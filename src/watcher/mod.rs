use crate::config::Config;
use crate::ssg::StaticSiteGenerator;
use notify::{Config as NotifyConfig, Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::time::sleep;
use tracing::{error, info, warn};

pub struct FileWatcher {
    config: Arc<Config>,
    watcher: RecommendedWatcher,
    rx: mpsc::Receiver<notify::Result<Event>>,
}

impl FileWatcher {
    pub fn new(config: Config) -> crate::Result<Self> {
        let config = Arc::new(config);
        let (tx, rx) = mpsc::channel(100);

        let watcher = RecommendedWatcher::new(
            move |res| {
                let _ = tx.blocking_send(res);
            },
            NotifyConfig::default().with_poll_interval(Duration::from_secs(1)),
        )
        .map_err(|e| crate::Error::Other(format!("Failed to create watcher: {}", e)))?;

        Ok(Self {
            config,
            watcher,
            rx,
        })
    }

    pub async fn watch_and_rebuild(&mut self) -> crate::Result<()> {
        let pages_dir = self.config.build.pages_dir.clone();
        let content_dir = self.config.build.content_dir.clone();

        // Watch directories
        if pages_dir.exists() {
            self.watcher
                .watch(&pages_dir, RecursiveMode::Recursive)
                .map_err(|e| crate::Error::Other(format!("Failed to watch pages: {}", e)))?;
            info!("Watching: {}", pages_dir.display());
        }

        if content_dir.exists() {
            self.watcher
                .watch(&content_dir, RecursiveMode::Recursive)
                .map_err(|e| crate::Error::Other(format!("Failed to watch content: {}", e)))?;
            info!("Watching: {}", content_dir.display());
        }

        // Debounce timer
        let mut pending_rebuild = false;
        let debounce_duration = Duration::from_millis(500);

        while let Some(res) = self.rx.recv().await {
            match res {
                Ok(event) => {
                    info!("File changed: {:?}", event.paths);
                    pending_rebuild = true;
                }
                Err(e) => {
                    warn!("Watch error: {:?}", e);
                }
            }

            // Debounce rebuilds
            if pending_rebuild {
                sleep(debounce_duration).await;

                // Clear any pending events
                while let Ok(_) = self.rx.try_recv() {}

                info!("Rebuilding site...");
                match self.rebuild().await {
                    Ok(_) => info!("Rebuild complete"),
                    Err(e) => error!("Rebuild failed: {}", e),
                }

                pending_rebuild = false;
            }
        }

        Ok(())
    }

    async fn rebuild(&self) -> crate::Result<()> {
        let config = (*self.config).clone();
        let generator = StaticSiteGenerator::new(config)?;
        generator.generate().await
    }
}
