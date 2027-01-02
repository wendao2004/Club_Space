/* Sets the colour scheme before first paint (was inline in index.html; external so a strict script-src 'self' CSP allows it). */
(function () {
  try {
    var p = localStorage.getItem("appearance");
    var d = p === "dark" || (p !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", d);
  } catch (e) {}
})();
