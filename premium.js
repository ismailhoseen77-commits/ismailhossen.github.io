/* Mihadx premium motion layer: scroll reveal + card spotlight.
   Presentation only — reads no form data, touches no order/payment flow. */
(function () {
  "use strict";
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function tagReveal(root) {
    var sel = "main section, #bannerSliderContainer, #noticeImageWrap, " +
      "#homeGamesGrid > *, #homePackagesGrid > *, #dynamicGamesGrid > *, " +
      "#userPackagesGrid > *, footer > div";
    (root || document).querySelectorAll(sel).forEach(function (el) {
      if (!el.classList.contains("mx-reveal")) el.classList.add("mx-reveal");
      if (reduced || !("IntersectionObserver" in window)) el.classList.add("mx-in");
      else io.observe(el);
    });
  }

  var io = ("IntersectionObserver" in window) ? new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add("mx-in"); io.unobserve(e.target); }
    });
  }, { threshold: 0.08, rootMargin: "0px 0px -4% 0px" }) : null;

  /* Spotlight follows pointer/touch on product & game cards */
  var cardSel = "#homeGamesGrid > *, #homePackagesGrid > *, " +
                "#dynamicGamesGrid > *, #userPackagesGrid > *";
  document.addEventListener("pointermove", function (e) {
    var card = e.target.closest ? e.target.closest(cardSel) : null;
    if (!card) return;
    var r = card.getBoundingClientRect();
    card.style.setProperty("--mx-x", ((e.clientX - r.left) / r.width * 100) + "%");
    card.style.setProperty("--mx-y", ((e.clientY - r.top) / r.height * 100) + "%");
  }, { passive: true });

  function init() {
    tagReveal(document);
    /* Cards render from Firestore after load — reveal those too */
    ["homeGamesGrid", "homePackagesGrid", "dynamicGamesGrid", "userPackagesGrid"]
      .forEach(function (id) {
        var grid = document.getElementById(id);
        if (grid && "MutationObserver" in window) {
          new MutationObserver(function () { tagReveal(grid.parentNode || document); })
            .observe(grid, { childList: true });
        }
      });
    /* Safety: never leave content hidden */
    setTimeout(function () {
      document.querySelectorAll(".mx-reveal:not(.mx-in)")
        .forEach(function (el) { el.classList.add("mx-in"); });
    }, 3500);
  }

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", init);
  else init();
})();
