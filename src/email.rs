use lettre::message::{header, Mailbox};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Message, SmtpTransport, Transport};
use serde::Deserialize;
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Clone, Deserialize)]
pub struct SmtpConfig {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub from_name: String,
    pub from_email: String,
}

impl Default for SmtpConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            host: "smtp.qq.com".to_string(),
            port: 465,
            username: String::new(),
            password: String::new(),
            from_name: "我的网站".to_string(),
            from_email: String::new(),
        }
    }
}

#[derive(Clone)]
pub struct EmailService {
    config: Arc<RwLock<SmtpConfig>>,
}

impl EmailService {
    pub fn new(config: SmtpConfig) -> Self {
        Self {
            config: Arc::new(RwLock::new(config)),
        }
    }

    pub async fn update_config(&self, config: SmtpConfig) {
        *self.config.write().await = config;
    }

    pub async fn send_verification_code(&self, to_email: &str, code: &str) -> Result<(), String> {
        let config = self.config.read().await;
        
        if !config.enabled {
            return Err("邮件服务未启用".to_string());
        }

        let from_mailbox: Mailbox = format!("{} <{}>", config.from_name, config.from_email)
            .parse()
            .map_err(|e| format!("发件人地址错误: {}", e))?;

        let html_content = format!(
            r#"<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;-webkit-font-smoothing:antialiased;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f5;padding:40px 20px;">
<tr>
<td align="center">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.08);">
<tr>
<td style="padding:40px 36px 32px;background:linear-gradient(135deg,#667eea 0%,#764ba2 100%);text-align:center;">
<h1 style="margin:0;color:#ffffff;font-size:26px;font-weight:600;letter-spacing:1px;">邮箱验证码</h1>
<p style="margin:12px 0 0;color:rgba(255,255,255,0.85);font-size:14px;">您正在注册账号，请输入以下验证码完成验证</p>
</td>
</tr>
<tr>
<td style="padding:40px 36px;text-align:center;">
<p style="margin:0 0 24px;color:#666666;font-size:15px;line-height:1.6;">您的验证码为（<strong style="color:#333;">5分钟内有效</strong>）</p>
<div style="display:inline-block;background:linear-gradient(135deg,#f5f7fa 0%,#c3cfe2 100%);border:2px dashed #667eea;border-radius:12px;padding:20px 48px;margin:0 auto;">
<span style="font-size:42px;font-weight:700;color:#667eea;letter-spacing:8px;font-family:'Courier New',monospace;text-shadow:0 2px 4px rgba(102,126,234,0.2);">{code}</span>
</div>
</td>
</tr>
<tr>
<td style="padding:28px 36px 36px;background:#fafafa;border-top:1px solid #eeeeee;">
<p style="margin:0 0 12px;color:#999999;font-size:13px;text-align:center;line-height:1.6;">
如果这不是您的操作，请忽略此邮件<br>
或立即修改密码以保护账号安全
</p>
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;">
<tr><td align="center" style="padding:0;">
<p style="margin:0;color:#cccccc;font-size:12px;">
此邮件由 <span style="color:#667eea;font-weight:500;">{from_name}</span> 系统自动发送<br>
请勿直接回复此邮件
</p>
</td></tr>
</table>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>"#,
            code = code,
            from_name = config.from_name
        );

        let email = Message::builder()
            .from(from_mailbox)
            .to(to_email.parse::<Mailbox>().map_err(|e| format!("收件人地址错误: {}", e))?)
            .subject("【注册验证】您的邮箱验证码")
            .header(header::ContentType::TEXT_HTML)
            .body(html_content)
            .map_err(|e| format!("邮件内容错误: {}", e))?;

        let transport = SmtpTransport::relay(&config.host)
            .map_err(|e| format!("SMTP服务器连接失败: {}", e))?
            .port(config.port)
            .credentials(Credentials::new(config.username.clone(), config.password.clone()))
            .build();

        transport.send(&email).map_err(|e| format!("邮件发送失败: {}", e)).map(|_| ())
    }

    pub async fn send_raw_email(&self, to_email: &str, subject: &str, html_content: &str) -> Result<(), String> {
        let config = self.config.read().await;
        
        if !config.enabled {
            return Err("邮件服务未启用".to_string());
        }

        let from_mailbox: Mailbox = format!("{} <{}>", config.from_name, config.from_email)
            .parse()
            .map_err(|e| format!("发件人地址错误: {}", e))?;

        let email = Message::builder()
            .from(from_mailbox)
            .to(to_email.parse::<Mailbox>().map_err(|e| format!("收件人地址错误: {}", e))?)
            .subject(subject)
            .header(header::ContentType::TEXT_HTML)
            .body(html_content.to_string())
            .map_err(|e| format!("邮件内容错误: {}", e))?;

        let transport = SmtpTransport::relay(&config.host)
            .map_err(|e| format!("SMTP服务器连接失败: {}", e))?
            .port(config.port)
            .credentials(Credentials::new(config.username.clone(), config.password.clone()))
            .build();

        transport.send(&email).map_err(|e| format!("邮件发送失败: {}", e)).map(|_| ())
    }
}
