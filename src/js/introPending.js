// Reload in the same session on a wide screen: hide the app from the very first paint;
// the loader reveals it (with the intro animation) once the page is ready.
try {
  if (sessionStorage.getItem('skycast_session_loaded') === 'true' &&
      window.matchMedia('(min-width: 768px)').matches) {
    document.documentElement.classList.add('intro-pending');
  }
} catch (e) { }