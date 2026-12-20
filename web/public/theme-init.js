(function() {
  try {
    var saved = localStorage.getItem('nairabooks.theme');
    var isDark = saved === 'dark' || (!saved && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
      document.documentElement.style.colorScheme = 'dark';
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.colorScheme = 'light';
    }
  } catch(e) {}
  try {
    // Desktop sidebar folded to an icon rail (TopNavCapsule): set before paint, so no flash.
    if (localStorage.getItem('nairabooks.sidebar') === 'collapsed') {
      document.documentElement.setAttribute('data-nb-sidebar', 'collapsed');
    }
  } catch(e) {}
})();
