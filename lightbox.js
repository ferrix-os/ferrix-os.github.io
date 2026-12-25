// Opens a figure's picture large, in a <dialog>: arrows go through the page's pictures, Esc or a click beside the picture closes.
(() => {
  const figures = [...document.querySelectorAll('.hero-shot, .gallery figure')];
  if (!figures.length || typeof HTMLDialogElement === 'undefined') return;

  const box = document.createElement('dialog');
  box.className = 'lightbox';
  box.setAttribute('aria-label', 'Picture');
  box.innerHTML = `
    <button type="button" class="lb-close" aria-label="Close">×</button>
    <button type="button" class="lb-prev" aria-label="Previous picture">‹</button>
    <figure><img alt=""><figcaption></figcaption></figure>
    <button type="button" class="lb-next" aria-label="Next picture">›</button>`;
  document.body.append(box);
  const picture = box.querySelector('img');
  const caption = box.querySelector('figcaption');
  let at = 0;

  function show(i) {
    at = (i + figures.length) % figures.length;
    const from = figures[at].querySelector('img');
    picture.src = from.src;
    picture.alt = from.alt;
    const full = document.createElement('a');
    full.href = from.src;
    full.target = '_blank';
    full.rel = 'noopener';
    full.textContent = 'Full size';
    const text = figures[at].querySelector('figcaption');
    caption.replaceChildren(...(text ? [...text.cloneNode(true).childNodes] : []), ' ', full);
  }

  figures.forEach((figure, i) => {
    const img = figure.querySelector('img');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'zoom';
    open.setAttribute('aria-label', 'Enlarge: ' + img.alt);
    img.replaceWith(open);
    open.append(img);
    open.addEventListener('click', () => { show(i); box.showModal(); });
  });

  box.querySelector('.lb-close').addEventListener('click', () => box.close());
  box.querySelector('.lb-prev').addEventListener('click', () => show(at - 1));
  box.querySelector('.lb-next').addEventListener('click', () => show(at + 1));
  box.addEventListener('click', (e) => { if (e.target === box || e.target.tagName === 'FIGURE') box.close(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(at - 1);
    if (e.key === 'ArrowRight') show(at + 1);
  });
})();
