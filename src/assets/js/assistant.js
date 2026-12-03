/**
 * Glyph chat assistant
 *
 * Opens the chat panel, sends the conversation to the assistant worker
 * (assistant-worker/ in this repo), and shows the reply as it streams in.
 * The conversation is kept in sessionStorage, so it follows the visitor from
 * page to page and is gone when they close the tab. "Send this chat to
 * Donald" emails the transcript through the same Web3Forms form as the
 * contact page.
 */
(function () {
    'use strict';

    var root = document.querySelector('[data-assistant]');
    if (!root || !window.fetch || !window.ReadableStream) {
        return;
    }

    var STORAGE_KEY = 'glyph-chat';
    var TEASER_KEY = 'glyph-teaser-seen';
    var ERROR_MARK = '\u0000ERROR';
    var MAX_MESSAGES = 19; // the worker allows 20, counting the reply
    var REPLY_TIMEOUT_MS = 45000;
    var SITE_HOST = 'purposefulsolutionswebdesign.com';

    var panel = root.querySelector('#assistant-panel');
    var launcher = root.querySelector('.assistant-launcher');
    var log = root.querySelector('[data-assistant-log]');
    var welcome = root.querySelector('[data-assistant-welcome]');
    var chips = root.querySelector('[data-assistant-chips]');
    var form = root.querySelector('[data-assistant-form]');
    var input = root.querySelector('[data-assistant-message]');
    var sendButton = form.querySelector('[type="submit"]');
    var handoff = root.querySelector('[data-assistant-handoff]');
    var handoffStatus = root.querySelector('[data-assistant-handoff-status]');
    var teaser = root.querySelector('[data-assistant-teaser]');

    var state = load();
    var busy = false;

    /* ---------------------------------------------------------------- state */

    function load() {
        try {
            var saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
            if (saved && Array.isArray(saved.messages)) {
                return saved;
            }
        } catch (error) {
            // Storage blocked or corrupted: start fresh
        }
        return { messages: [], open: false };
    }

    function save() {
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (error) {
            // Private browsing can block storage; the chat still works on this page
        }
    }

    /* ---------------------------------------------------------- open/close */

    function setOpen(open, focusInput) {
        state.open = open;
        save();
        panel.hidden = !open;
        root.classList.toggle('is-open', open);
        launcher.setAttribute('aria-expanded', String(open));
        if (open) {
            hideTeaser();
            scrollToEnd();
            if (focusInput) {
                input.focus();
            }
        }
    }

    Array.prototype.forEach.call(
        document.querySelectorAll('[data-assistant-open]'),
        function (button) {
            button.addEventListener('click', function () {
                setOpen(true, true);
            });
        }
    );

    root.querySelector('[data-assistant-close]').addEventListener('click', function () {
        setOpen(false);
        launcher.focus();
    });

    // Escape closes the chat, wherever focus is while it's open
    document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && state.open) {
            setOpen(false);
            launcher.focus();
        }
    });

    root.querySelector('[data-assistant-reset]').addEventListener('click', function () {
        if (busy) {
            return;
        }
        state.messages = [];
        save();
        render();
        input.focus();
    });

    /* --------------------------------------------------------------- teaser */

    function hideTeaser() {
        if (teaser) {
            teaser.hidden = true;
        }
        try {
            sessionStorage.setItem(TEASER_KEY, '1');
        } catch (error) {
            // ignore
        }
    }

    function maybeShowTeaser() {
        var seen = false;
        try {
            seen = sessionStorage.getItem(TEASER_KEY) === '1';
        } catch (error) {
            seen = true;
        }
        if (!teaser || seen || state.open || state.messages.length) {
            return;
        }
        window.setTimeout(function () {
            if (!state.open && window.matchMedia('(min-width: 700px)').matches) {
                teaser.hidden = false;
            }
        }, 6000);
    }

    if (teaser) {
        teaser.querySelector('[data-assistant-teaser-close]').addEventListener('click', hideTeaser);
    }

    /* ------------------------------------------------------------ rendering */

    // Turns links in a reply into clickable words. Glyph writes links as
    // [a few words](https://...); a bare https:// address also works.
    // Text is added with textContent, never as HTML, and only http(s) links are allowed.
    var LINK_PATTERN = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"]+/g;

    function addText(element, text) {
        var last = 0;
        var match;
        LINK_PATTERN.lastIndex = 0;
        while ((match = LINK_PATTERN.exec(text))) {
            var label = match[1];
            var url = label ? match[2] : match[0].replace(/[.,;:!?)\]]+$/, '');
            var length = label ? match[0].length : url.length;
            element.appendChild(document.createTextNode(text.slice(last, match.index)));
            var link = document.createElement('a');
            link.href = url;
            link.textContent = label || url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
            if (url.indexOf(SITE_HOST) === -1) {
                link.target = '_blank';
                link.rel = 'noopener';
            }
            element.appendChild(link);
            last = match.index + length;
            LINK_PATTERN.lastIndex = last;
        }
        element.appendChild(document.createTextNode(text.slice(last)));
    }

    // While a reply streams in, hide a link that is only half written
    function withoutPartialLink(text) {
        return text.replace(/\[[^\]\n]*(\]\([^)\s]*)?$/, '');
    }

    function bubble(role, text, extraClass) {
        var item = document.createElement('div');
        item.className =
            'assistant-msg assistant-msg--' + role + (extraClass ? ' ' + extraClass : '');
        if (text) {
            addText(item, text);
        }
        log.appendChild(item);
        scrollToEnd();
        return item;
    }

    function render() {
        Array.prototype.forEach.call(log.querySelectorAll('.assistant-msg'), function (item) {
            item.remove();
        });
        state.messages.forEach(function (message) {
            bubble(message.role === 'user' ? 'user' : 'bot', message.content);
        });
        var empty = state.messages.length === 0;
        welcome.hidden = !empty;
        chips.hidden = !empty;
        if (state.messages.length >= MAX_MESSAGES) {
            showFull();
        }
    }

    // New chats start at the top, so the welcome is fully visible
    function scrollToEnd() {
        log.scrollTop = state.messages.length ? log.scrollHeight : 0;
    }

    function thinkingBubble() {
        var item = bubble('bot', '', 'assistant-msg--thinking');
        var img = document.createElement('img');
        img.src = '/assets/img/glyph/glyph-think.webp';
        img.alt = '';
        img.width = 34;
        img.height = 47;
        var label = document.createElement('span');
        label.textContent = 'Glyph is thinking';
        var dots = document.createElement('span');
        dots.className = 'assistant-dots';
        dots.setAttribute('aria-hidden', 'true');
        dots.innerHTML = '<i></i><i></i><i></i>';
        item.append(img, label, dots);
        return item;
    }

    function showFull() {
        bubble(
            'bot',
            'This chat is full. Book a free call with Donald to keep going, or start a new chat: ' +
                root.getAttribute('data-booking-url'),
            'assistant-msg--note'
        );
    }

    /* -------------------------------------------------------------- sending */

    function setBusy(value) {
        busy = value;
        sendButton.disabled = value;
        root.classList.toggle('is-busy', value);
    }

    function ask(text) {
        text = text.trim();
        if (!text || busy) {
            return;
        }
        if (state.messages.length >= MAX_MESSAGES) {
            showFull();
            return;
        }

        state.messages.push({ role: 'user', content: text });
        save();
        welcome.hidden = true;
        chips.hidden = true;
        bubble('user', text);
        input.value = '';
        resizeInput();
        setBusy(true);

        var reply = thinkingBubble();
        var controller = new AbortController();
        var timer = window.setTimeout(function () {
            controller.abort();
        }, REPLY_TIMEOUT_MS);

        fetch(root.getAttribute('data-endpoint'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messages: state.messages }),
            signal: controller.signal,
        })
            .then(function (response) {
                if (!response.ok) {
                    return response.text().then(function (message) {
                        // Only the worker's own messages (like "too many messages") are
                        // shown to visitors; everything else gets the friendly default.
                        var error = new Error(message);
                        error.friendly = response.status < 500 && message ? message : '';
                        throw error;
                    });
                }
                return readStream(response, reply);
            })
            .then(function (text) {
                state.messages.push({ role: 'assistant', content: text });
                save();
                reply.className = 'assistant-msg assistant-msg--bot';
                reply.textContent = '';
                addText(reply, text);
            })
            .catch(function (error) {
                // Take the question back out so the conversation stays valid, and
                // give it back to the visitor to try again.
                state.messages.pop();
                save();
                input.value = text;
                reply.className = 'assistant-msg assistant-msg--bot assistant-msg--note';
                reply.textContent = '';
                addText(
                    reply,
                    (error && error.friendly) ||
                        "Sorry, I couldn't answer just now. Please try again in a moment, or email info@purposefulsolutionswebdesign.com."
                );
            })
            .finally(function () {
                window.clearTimeout(timer);
                setBusy(false);
                scrollToEnd();
            });
    }

    // Shows the reply as it arrives and resolves with the full text.
    function readStream(response, reply) {
        var reader = response.body.getReader();
        var decoder = new TextDecoder();
        var text = '';
        var started = false;

        function next() {
            return reader.read().then(function (chunk) {
                if (chunk.done) {
                    text += decoder.decode();
                    if (text.indexOf(ERROR_MARK) !== -1 || !text.trim()) {
                        throw new Error('');
                    }
                    return text.trim();
                }
                text += decoder.decode(chunk.value, { stream: true });
                if (text.indexOf(ERROR_MARK) === -1) {
                    if (!started) {
                        started = true;
                        reply.className = 'assistant-msg assistant-msg--bot';
                    }
                    reply.textContent = '';
                    addText(reply, withoutPartialLink(text));
                    scrollToEnd();
                }
                return next();
            });
        }
        return next();
    }

    form.addEventListener('submit', function (event) {
        event.preventDefault();
        ask(input.value);
    });

    // Enter sends; Shift+Enter adds a new line
    input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            ask(input.value);
        }
    });

    function resizeInput() {
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 140) + 'px';
    }
    input.addEventListener('input', resizeInput);

    Array.prototype.forEach.call(root.querySelectorAll('[data-assistant-ask]'), function (chip) {
        chip.addEventListener('click', function () {
            ask(chip.textContent);
        });
    });

    /* --------------------------------------------- send the chat to Donald */

    function showHandoff(show) {
        handoff.hidden = !show;
        form.hidden = show;
        handoffStatus.textContent = '';
        if (show) {
            handoff.querySelector('input[name="name"]').focus();
        } else {
            input.focus();
        }
    }

    root.querySelector('[data-assistant-handoff-open]').addEventListener('click', function () {
        showHandoff(true);
    });
    root.querySelector('[data-assistant-handoff-cancel]').addEventListener('click', function () {
        showHandoff(false);
    });

    handoff.addEventListener('submit', function (event) {
        event.preventDefault();
        if (!handoff.reportValidity()) {
            return;
        }
        var name = handoff.elements.name.value.trim();
        var email = handoff.elements.email.value.trim();
        var transcript = state.messages.length
            ? state.messages
                  .map(function (message) {
                      return (
                          (message.role === 'user' ? name || 'Visitor' : 'Glyph') +
                          ': ' +
                          message.content
                      );
                  })
                  .join('\n\n')
            : '(The visitor asked to be contacted before chatting.)';

        var data = new FormData();
        data.append('access_key', root.getAttribute('data-form-key'));
        data.append('subject', 'Glyph chat from ' + name);
        data.append('from_name', 'Glyph chat assistant');
        data.append('name', name);
        data.append('email', email);
        data.append('page', window.location.pathname);
        data.append('message', transcript);
        data.append('botcheck', handoff.elements.botcheck.checked ? 'true' : '');

        var submit = handoff.querySelector('[type="submit"]');
        submit.disabled = true;
        handoffStatus.textContent = 'Sending...';

        fetch(root.getAttribute('data-form-endpoint'), {
            method: 'POST',
            headers: { Accept: 'application/json' },
            body: data,
        })
            .then(function (response) {
                return response.json().then(function (result) {
                    if (!response.ok || result.success === false) {
                        throw new Error();
                    }
                });
            })
            .then(function () {
                handoff.reset();
                handoff.hidden = true;
                form.hidden = false;
                input.focus();
                var item = bubble('bot', '', 'assistant-msg--sent');
                var img = document.createElement('img');
                img.src = '/assets/img/glyph/glyph-celebrate.webp';
                img.alt = '';
                img.width = 90;
                img.height = 98;
                var text = document.createElement('p');
                text.textContent =
                    'Sent! Donald has the chat and will reply to ' +
                    email +
                    ', usually within two business days.';
                item.append(img, text);
                scrollToEnd();
            })
            .catch(function () {
                handoffStatus.textContent =
                    "That didn't send. Please try again, or email info@purposefulsolutionswebdesign.com.";
            })
            .finally(function () {
                submit.disabled = false;
            });
    });

    /* ----------------------------------------------------------------- start */

    render();
    if (state.open) {
        setOpen(true, false);
    }
    maybeShowTeaser();
})();
