// Contenedor de los avisos de abajo a la izquierda (version nueva del programa y
// del pendant), para que se apilen en vez de taparse.

export const noticeRoot = (): HTMLElement => {
    let root = document.getElementById('cncuyo-notices');
    if (!root) {
        root = document.createElement('div');
        root.id = 'cncuyo-notices';
        Object.assign(root.style, {
            position: 'fixed',
            left: '5rem',
            bottom: '1rem',
            zIndex: '950',
            display: 'flex',
            flexDirection: 'column-reverse',
            gap: '0.75rem',
            pointerEvents: 'none',
        });
        document.body.appendChild(root);
    }
    return root;
};
