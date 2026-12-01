/**
 * Recent work videos (home page)
 *
 * The scroll-through videos load and play only while they are on screen, so
 * they cost nothing until a visitor reaches them. Visitors who ask for reduced
 * motion get the poster image and a play button instead of autoplay.
 */
(function () {
    'use strict';

    const videos = document.querySelectorAll('.showcase-video');
    if (!videos.length) {
        return;
    }

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || !('IntersectionObserver' in window)) {
        videos.forEach(function (video) {
            video.removeAttribute('loop');
            video.setAttribute('controls', '');
        });
        return;
    }

    const observer = new IntersectionObserver(
        function (entries) {
            entries.forEach(function (entry) {
                const video = entry.target;
                if (entry.isIntersecting) {
                    video.play().catch(function () {
                        video.setAttribute('controls', '');
                    });
                } else {
                    video.pause();
                }
            });
        },
        { threshold: 0.25 }
    );

    videos.forEach(function (video) {
        observer.observe(video);
    });
})();
