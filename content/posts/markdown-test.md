---
title: "Markdown 渲染测试"
date: 2026-07-27
tags: [测试, Markdown]
cover: "https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=800&h=400&fit=crop"
---

## 代码高亮测试

### Rust 代码

```rust
fn main() {
    println!("Hello, World!");
    
    let numbers = vec![1, 2, 3, 4, 5];
    let sum: i32 = numbers.iter().sum();
    println!("Sum: {}", sum);
}
```

### JavaScript 代码

```javascript
function fibonacci(n) {
    if (n <= 1) return n;
    return fibonacci(n - 1) + fibonacci(n - 2);
}

console.log(fibonacci(10));
```

### Python 代码

```python
def quicksort(arr):
    if len(arr) <= 1:
        return arr
    pivot = arr[len(arr) // 2]
    left = [x for x in arr if x < pivot]
    middle = [x for x in arr if x == pivot]
    right = [x for x in arr if x > pivot]
    return quicksort(left) + middle + quicksort(right)
```

## 表格测试

| 功能 | 状态 | 说明 |
|------|------|------|
| 文章 | ✅ | Markdown 渲染 |
| 相册 | ✅ | 瀑布流布局 |
| 评论 | ✅ | 支持审核 |

## 引用测试

> 这是一段引用文字。
> 
> 可以有多行。

## 列表测试

### 无序列表

- 第一项
- 第二项
  - 嵌套项 1
  - 嵌套项 2
- 第三项

### 有序列表

1. 第一步
2. 第二步
3. 第三步

## 强调测试

**粗体文字** 和 *斜体文字* 以及 ~~删除线~~。

`行内代码` 也应该有样式。
