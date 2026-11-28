/* Reportly landing — navigation, billing toggle, early-access form. */
(function () {
  "use strict";

  /* ---- Mobile navigation ---- */
  var toggle = document.getElementById("navToggle");
  var links = document.getElementById("navLinks");

  function setNav(open) {
    if (!toggle || !links) return;
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    links.classList.toggle("is-open", open);
  }

  if (toggle && links) {
    toggle.addEventListener("click", function () {
      setNav(toggle.getAttribute("aria-expanded") !== "true");
    });
    links.addEventListener("click", function (event) {
      if (event.target.closest("a")) setNav(false);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        setNav(false);
        toggle.focus();
      }
    });
    window.addEventListener("resize", function () {
      if (window.innerWidth > 980) setNav(false);
    });
  }

  /* ---- Monthly / annual pricing ---- */
  var monthlyBtn = document.getElementById("billMonthly");
  var annualBtn = document.getElementById("billAnnual");
  var prices = Array.prototype.slice.call(document.querySelectorAll(".tier__price b"));
  var perLines = Array.prototype.slice.call(document.querySelectorAll("[data-per]"));
  var perText = {
    monthly: "Billed monthly. Cancel any time.",
    annual: "Two months free. Cancel any time."
  };

  function setBilling(mode) {
    var annual = mode === "annual";
    if (monthlyBtn) monthlyBtn.setAttribute("aria-pressed", annual ? "false" : "true");
    if (annualBtn) annualBtn.setAttribute("aria-pressed", annual ? "true" : "false");
    prices.forEach(function (el) {
      var value = annual ? el.getAttribute("data-annual") : el.getAttribute("data-price");
      if (value) el.textContent = "$" + value;
    });
    perLines.forEach(function (el) {
      var tier = el.closest(".tier");
      var price = tier ? tier.querySelector("[data-annual-total]") : null;
      if (annual && price) {
        el.textContent = "$" + price.getAttribute("data-annual-total") + " billed once a year.";
      } else {
        el.textContent = annual ? perText.annual : perText.monthly;
      }
    });
  }

  if (monthlyBtn && annualBtn) {
    monthlyBtn.addEventListener("click", function () { setBilling("monthly"); });
    annualBtn.addEventListener("click", function () { setBilling("annual"); });
    setBilling("monthly");
  }

  /* ---- Early-access form ----
     Static prototype: nothing is transmitted or stored. Wire the submit
     handler to your waitlist provider (or a Creem pre-order link) on launch. */
  var form = document.getElementById("waitlistForm");
  var status = document.getElementById("formStatus");
  var email = document.getElementById("email");

  if (form && status && email) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var value = email.value.trim();
      var valid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
      if (!valid) {
        status.setAttribute("data-state", "error");
        status.textContent = "That email address does not look right. Mind checking it?";
        email.setAttribute("aria-invalid", "true");
        email.focus();
        return;
      }
      email.removeAttribute("aria-invalid");
      status.setAttribute("data-state", "ok");
      status.textContent = "You are on the list. We will email " + value + " when your workspace is ready — usually within a week.";
      form.querySelector("button[type=submit]").textContent = "On the list";
      form.querySelector("button[type=submit]").disabled = true;
    });
    email.addEventListener("input", function () {
      if (status.getAttribute("data-state") === "error") {
        status.removeAttribute("data-state");
        status.textContent = "";
      }
    });
  }
})();
