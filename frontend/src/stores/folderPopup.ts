// 标记当前是否有「文件夹弹窗」处于打开状态。
// Nav.tsx 的全局滚轮翻页 handler 会读取它：文件夹打开时滚轮属于文件夹内页，
// 不再触发全局翻页（用户 2026-09-05 反馈：打开文件夹后滚轮还在翻整页是反的）。
// 用普通对象而非 React state，是因为滚轮事件发生在 window 上、需要同步读取，
// 且避免额外的组件重渲染。
export const folderPopupOpen = { current: false };
