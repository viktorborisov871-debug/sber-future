const cabinet = location.pathname.replace(/\/$/, '') === '/cabinet' || location.hash === '#cabinet';
if (cabinet) {
  void import('./main');
} else {
  void import('./shop-entry');
}
