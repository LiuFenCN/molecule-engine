import { Link, useNavigate } from 'react-router-dom';
import { useThemeColors } from '@/hooks/useTheme';

// TODO: 替换为你的真实邮箱（告诉我即可一键替换）
const CONTACT_EMAIL = '792818521@qq.com';

export default function NotFound() {
  const tc = useThemeColors();
  const navigate = useNavigate();

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: 'transparent',
      }}
    >
      <div
        style={{
          maxWidth: 460,
          width: '100%',
          textAlign: 'center',
          padding: '44px 32px',
          borderRadius: 20,
          background: tc.glassBg,
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
          border: `1px solid ${tc.glassBorder}`,
          boxShadow: '0 8px 32px rgba(0,0,0,0.25)',
        }}
      >
        <div
          style={{
            fontSize: 96,
            fontWeight: 800,
            lineHeight: 1,
            letterSpacing: -2,
            color: tc.accent,
            textShadow: tc.textShadow,
          }}
        >
          404
        </div>
        <h1
          style={{
            margin: '18px 0 8px',
            fontSize: 20,
            fontWeight: 600,
            color: tc.textPrimary,
          }}
        >
          站点维护中
        </h1>
        <p
          style={{
            margin: '0 0 28px',
            fontSize: 14,
            lineHeight: 1.6,
            color: tc.textSecondary,
          }}
        >
          你访问的页面暂时无法访问，可能正在维护或尚未发布。
          <br />
          如有需要，欢迎通过邮箱联系我：
          <br />
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            style={{
              color: tc.accent,
              textDecoration: 'none',
              fontWeight: 600,
            }}
          >
            {CONTACT_EMAIL}
          </a>
        </p>
        <div
          style={{
            display: 'flex',
            gap: 12,
            justifyContent: 'center',
            flexWrap: 'wrap',
          }}
        >
          <button
            onClick={() => navigate('/nav')}
            style={{
              padding: '10px 20px',
              borderRadius: 10,
              border: 'none',
              fontSize: 14,
              fontWeight: 600,
              color: '#fff',
              background: tc.accent,
              cursor: 'pointer',
            }}
          >
            返回导航站
          </button>
          <Link
            to="/blog"
            style={{
              padding: '10px 20px',
              borderRadius: 10,
              fontSize: 14,
              fontWeight: 600,
              color: tc.textPrimary,
              textDecoration: 'none',
              border: `1px solid ${tc.glassBorder}`,
              background: 'transparent',
            }}
          >
            回到博客首页
          </Link>
        </div>
      </div>
    </div>
  );
}
