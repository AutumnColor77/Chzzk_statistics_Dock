// Each direct child represents one entry in the saved order.
export function enableReorder(container, move) {
    let source;
    const item = target => Array.from(container.children).find(child => child.contains(target));
    const index = node => Array.from(container.children).indexOf(node);
    function clear() {
        container.querySelector('.drop-target')?.classList.remove('drop-target');
    }
    container.addEventListener('dragstart', event => {
        source = item(event.target);
        if (!source) return;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(index(source)));
    });
    container.addEventListener('dragover', event => {
        if (!source) return;
        event.preventDefault();
        clear();
        const target = item(event.target);
        if (target && target !== source) target.classList.add('drop-target');
    });
    container.addEventListener('drop', event => {
        if (!source) return;
        event.preventDefault();
        const from = index(source);
        const to = index(item(event.target));
        source = null;
        clear();
        if (from >= 0 && to >= 0 && from !== to) move(from, to);
    });
    container.addEventListener('dragend', () => { source = null; clear(); });
    container.addEventListener('keydown', event => {
        if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const from = index(item(event.target));
        const to = from + (event.key === 'ArrowRight' ? 1 : -1);
        if (from < 0 || !container.children[to]) return;
        move(from, to);
        const target = container.children[to];
        (target.querySelector('button') || target).focus();
    });
}
