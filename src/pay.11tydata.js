// The Pay page is only built when payments.enabled is true in site.json.
export default {
    eleventyComputed: {
        permalink: (data) => (data.site.payments.enabled ? '/pay.html' : false),
    },
};
