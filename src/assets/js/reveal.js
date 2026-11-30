/**
 * Scroll reveal (home page)
 *
 * Elements with the "reveal" class fade up the first time they scroll into
 * view. The CSS only hides them once this script has added "reveal-ready" to
 * the page, so if the script never runs, nothing stays hidden. Visitors who
 * ask for reduced motion see everything right away.
 */
(function () {
    'use strict';

    const items = document.querySelectorAll('.reveal');
    if (!items.length) {
        return;
    }

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || !('IntersectionObserver' in window)) {
        return;
    }

    document.documentElement.classList.add('reveal-ready');

    const observer = new IntersectionObserver(
        function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    observer.unobserve(entry.target);
                }
            });
        },
        { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }
    );

    items.forEach(function (item) {
        observer.observe(item);
    });
})();
