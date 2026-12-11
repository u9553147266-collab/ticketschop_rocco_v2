/* main.js – Start der Anwendung */
(function () {
  const PT = window.PT;
  PT.updateCartBadge();
  PT.renderAuthNav();
  PT.route();
  PT.loadShop();
  PT.restoreSession();
})();
