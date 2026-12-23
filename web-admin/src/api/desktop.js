export const desktop = window.codexMonitor;

export async function runDesktop(action) {
  if (!desktop) throw new Error('请在桌面应用中操作。');
  const result = await action(desktop);
  if (!result || result.error) throw new Error(result?.error || '操作未完成，请重试。');
  return result;
}
