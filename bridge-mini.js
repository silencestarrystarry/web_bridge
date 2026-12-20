// Compatible classic script entry for self-hosted pages.
(function () {
  const boot = document.createElement("script");
  boot.src = new URL("src/boot.js?v=5.1.0", document.currentScript.src).href;
  document.head.appendChild(boot);
})();
