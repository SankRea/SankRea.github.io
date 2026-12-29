(() => {
  let title;
  let timer;

  // PJAX replaces the title while keeping this script alive.
  document.addEventListener('pjax:success', () => {
    clearTimeout(timer);
    title = undefined;
  });
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (document.hidden) {
      title ??= document.title;
      document.title = '暂时失去地球信号…';
    } else if (title !== undefined) {
      document.title = '已重新建立星际连接';
      timer = setTimeout(() => {
        document.title = title;
        title = undefined;
      }, 2000);
    }
  });
})();
