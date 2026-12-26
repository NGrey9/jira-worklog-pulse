'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WorklogPulseCalc = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var CURRENCY_SYMBOLS = {
    USD: '$',
    EUR: '€',
    GBP: '£'
  };

  function clampInt(val, min, max, fallback) {
    var num = Number.parseInt(String(val), 10);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
  }

  /**
   * Mirrors src/core/worklog-engine.ts: exact BigInt integer-cents computation
   * with commercial half-up rounding and zero floating-point drift.
   */
  function calculateAmountCents(durationMinutes, hourlyRateCents) {
    var mins = BigInt(clampInt(durationMinutes, 0, 1000000, 0));
    var rate = BigInt(clampInt(hourlyRateCents, 0, 100000000, 0));
    return Number((rate * mins + 30n) / 60n);
  }

  function formatCents(cents, currency) {
    var sym = Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, currency)
      ? CURRENCY_SYMBOLS[currency]
      : '$';
    var abs = Math.abs(Math.trunc(cents));
    var major = Math.floor(abs / 100).toLocaleString('en-US');
    var minor = String(abs % 100).padStart(2, '0');
    return (cents < 0 ? '-' : '') + sym + major + '.' + minor;
  }

  /**
   * Calculates monthly Atlassian Forge Marketplace target seat licensing & billable capture.
   */
  function calculatePulseEstimate(input) {
    var seats = clampInt(input.seats, 1, 5000, 25);
    var billableMinutesPerSeat = clampInt(input.billableMinutesPerSeat, 1, 12000, 600);
    var hourlyRateDollars = clampInt(input.hourlyRateDollars, 10, 1000, 125);
    var currency = Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, input.currency)
      ? input.currency
      : 'USD';

    var hourlyRateCents = hourlyRateDollars * 100;
    var totalMinutes = seats * billableMinutesPerSeat;
    var totalBillableCents = calculateAmountCents(totalMinutes, hourlyRateCents);

    var marketplaceMonthlyCents = 0;
    var tierLabel = 'Free Tier (<= 10 users)';
    if (seats > 10 && seats <= 100) {
      marketplaceMonthlyCents = seats * 120;
      tierLabel = 'Standard Team ($1.20/user/mo)';
    } else if (seats > 100 && seats <= 250) {
      marketplaceMonthlyCents = seats * 95;
      tierLabel = 'Growth Team ($0.95/user/mo)';
    } else if (seats > 250) {
      marketplaceMonthlyCents = seats * 80;
      tierLabel = 'Enterprise Team ($0.80/user/mo)';
    }

    return {
      seats: seats,
      currency: currency,
      totalMinutes: totalMinutes,
      totalHoursFormatted: (totalMinutes / 60).toFixed(2) + ' h',
      hourlyRateFormatted: formatCents(hourlyRateCents, currency) + ' / hr',
      totalBillableCents: totalBillableCents,
      totalBillableFormatted: formatCents(totalBillableCents, currency),
      tierLabel: tierLabel,
      marketplaceMonthlyCents: marketplaceMonthlyCents,
      marketplaceMonthlyFormatted: formatCents(marketplaceMonthlyCents, 'USD') + ' / mo',
      selfHostedFormatted: '$0.00 / mo (MIT + Atlassian Forge)'
    };
  }

  function initDom() {
    if (typeof document === 'undefined') return;

    var toggle = document.getElementById('nav-toggle');
    var nav = document.getElementById('primary-nav');
    if (toggle && nav) {
      toggle.addEventListener('click', function () {
        var isOpen = nav.classList.toggle('is-open');
        toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
    }

    var seatsEl = document.getElementById('est-seats');
    var minsEl = document.getElementById('est-minutes');
    var rateEl = document.getElementById('est-rate');
    var currEl = document.getElementById('est-currency');
    if (!seatsEl || !minsEl || !rateEl || !currEl) return;

    var outHours = document.getElementById('out-hours');
    var outRate = document.getElementById('out-rate');
    var outBillable = document.getElementById('out-billable');
    var outTier = document.getElementById('out-tier');
    var outMarketplace = document.getElementById('out-marketplace');
    var outSelfHost = document.getElementById('out-selfhost');

    function render() {
      var res = calculatePulseEstimate({
        seats: seatsEl.value,
        billableMinutesPerSeat: minsEl.value,
        hourlyRateDollars: rateEl.value,
        currency: currEl.value
      });
      if (outHours) outHours.textContent = res.totalHoursFormatted + ' (' + res.totalMinutes + ' min)';
      if (outRate) outRate.textContent = res.hourlyRateFormatted;
      if (outBillable) outBillable.textContent = res.totalBillableFormatted;
      if (outTier) outTier.textContent = res.tierLabel;
      if (outMarketplace) outMarketplace.textContent = res.marketplaceMonthlyFormatted;
      if (outSelfHost) outSelfHost.textContent = res.selfHostedFormatted;
    }

    ['change', 'input'].forEach(function (evt) {
      seatsEl.addEventListener(evt, render);
      minsEl.addEventListener(evt, render);
      rateEl.addEventListener(evt, render);
      currEl.addEventListener(evt, render);
    });

    render();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initDom);
    } else {
      initDom();
    }
  }

  return {
    calculateAmountCents: calculateAmountCents,
    formatCents: formatCents,
    calculatePulseEstimate: calculatePulseEstimate
  };
});
