/**
 * Search suggestions (desktop):
 *  - rows animate in one by one when the list opens (not again on every keystroke while typing),
 *  - the list always closes when you press anywhere outside it. This listens in the capture phase,
 *    so widgets that stop click propagation (map controls, popups, notifications) cannot keep it open.
 */
const box = document.getElementById('search-results');
const input = document.getElementById('city-input');

if (box) {
    let wasHidden = box.classList.contains('hidden');
    let timer;

    // Only reacts to a real open/close. Touching classList always re-fires this observer,
    // so every path that changes nothing must return before writing to the DOM.
    new MutationObserver(() => {
        const hidden = box.classList.contains('hidden');
        if (hidden === wasHidden) return;
        wasHidden = hidden;

        clearTimeout(timer);
        if (hidden) {
            if (box.classList.contains('sr-fresh')) box.classList.remove('sr-fresh');
        } else {
            box.classList.add('sr-fresh');
            timer = setTimeout(() => {
                if (box.classList.contains('sr-fresh')) box.classList.remove('sr-fresh');
            }, 900);
        }
    }).observe(box, { attributes: true, attributeFilter: ['class'] });

    const close = () => {
        if (!box.classList.contains('hidden')) box.classList.add('hidden');
    };

    document.addEventListener('pointerdown', (event) => {
        if (box.classList.contains('hidden')) return;
        if (box.contains(event.target) || (input && input.contains(event.target))) return;
        close();
    }, true);

    // Tabbing out of the field closes the list as well
    if (input) {
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Tab') close();
        });
    }
}
