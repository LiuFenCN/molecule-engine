---
title: "React + TypeScript 实用技巧合集"
date: 2026-07-26
---

## 写给日常开发者的 TypeScript 技巧

在 React 项目中使用 TypeScript 已经成为标配。这里分享一些日常开发中常用的技巧。

### 1. 用 satisfies 替代 as

```typescript
// 不推荐
const config = { theme: 'dark', lang: 'zh' } as const;

// 推荐：保留自动推导类型的同时做类型检查
const config = { theme: 'dark', lang: 'zh' } satisfies Record<string, string>;
```

### 2. 组件 Props 的最佳实践

```typescript
interface ButtonProps {
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  children: React.ReactNode;
  onClick?: () => void;
}

function Button({ variant = 'primary', size = 'md', children, onClick }: ButtonProps) {
  return (
    <button className={`btn btn-${variant} btn-${size}`} onClick={onClick}>
      {children}
    </button>
  );
}
```

### 3. 自定义 Hook 的类型安全

```typescript
function useFetch<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(url)
      .then(res => res.json())
      .then(setData)
      .finally(() => setLoading(false));
  }, [url]);

  return { data, loading };
}

// 使用时类型自动推导
const { data: users } = useFetch<User[]>('/api/users');
```

> TypeScript 不是银弹，但没有 TypeScript 是万万不能的。