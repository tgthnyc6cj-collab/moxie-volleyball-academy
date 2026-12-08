(() => {
  const shop = document.querySelector('#team-shop');
  const form = shop.querySelector('#shop-form');
  const submit = form.querySelector('button[type="submit"]');
  const status = shop.querySelector('#shop-status');
  const items = shop.querySelector('#shopitems');
  const total = shop.querySelector('#shoptotal');
  const count = document.querySelector('#shopcount');
  const addButtons = [...shop.querySelectorAll('[data-add]')];
  const products = [
    { name: 'Signature Black Tee', price: 25 },
    { name: 'Sage Green Tee', price: 32 },
  ];
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const bag = new Map();
  const pendingOrders = new Map();
  let sending = false;

  function render() {
    let quantity = 0;
    let subtotal = 0;
    items.replaceChildren();

    for (const [key, line] of bag) {
      const row = document.createElement('div');
      const description = document.createElement('span');
      const remove = document.createElement('button');
      row.className = 'shopline';
      description.textContent = `${line.name}, adult ${line.size} × ${line.quantity} · ${currency.format(line.price * line.quantity)}`;
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${line.name}, adult ${line.size}`);
      remove.disabled = sending;
      remove.addEventListener('click', () => {
        bag.delete(key);
        status.textContent = '';
        render();
        (items.querySelector('button') || addButtons[line.productIndex]).focus();
      });
      row.append(description, remove);
      items.append(row);
      quantity += line.quantity;
      subtotal += line.price * line.quantity;
    }

    if (!bag.size) items.textContent = 'Your bag is empty.';
    count.textContent = quantity;
    total.value = currency.format(subtotal);
    submit.disabled = sending || !bag.size;
    addButtons.forEach(button => { button.disabled = sending; });
  }

  for (const button of addButtons) {
    const productIndex = Number(button.dataset.add);
    const size = shop.querySelector(`#sz${productIndex}`);
    const quantity = shop.querySelector(`#qty${productIndex}`);
    quantity.required = true;
    button.addEventListener('click', () => {
      if (!quantity.reportValidity()) return;
      const key = `${productIndex}-${size.value}`;
      const updatedQuantity = (bag.get(key)?.quantity || 0) + quantity.valueAsNumber;
      if (updatedQuantity > 99) {
        status.textContent = 'Limit of 99 shirts per color and size.';
        return;
      }
      bag.set(key, { ...products[productIndex], productIndex, size: size.value, quantity: updatedQuantity });
      status.textContent = '';
      render();
    });
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending || !bag.size) return;

    const fields = Object.fromEntries(new FormData(form));
    if (fields._honey) return;
    const name = fields.name.trim();
    if (!name) {
      status.textContent = 'Please enter your name.';
      form.elements.namedItem('name').focus();
      return;
    }

    const payload = {
      name,
      email: fields.email.trim(),
      team: fields.team,
      notes: fields.notes.trim(),
      items: [...bag.values()].map(line => ({
        product: line.productIndex, size: line.size, quantity: line.quantity,
      })).sort((a, b) => a.product - b.product || a.size.localeCompare(b.size)),
    };
    sending = true;
    form.setAttribute('aria-busy', 'true');
    status.textContent = 'Saving your order request…';
    render();

    let storageKey;
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
      storageKey = 'moxie-order-' + Array.from(new Uint8Array(digest), byte =>
        byte.toString(16).padStart(2, '0')).join('');
      if (!pendingOrders.has(storageKey)) {
        let id = crypto.randomUUID();
        try {
          id = sessionStorage.getItem(storageKey) || id;
          sessionStorage.setItem(storageKey, id);
        } catch {
          // The in-memory reference still prevents duplicate submissions on this page.
        }
        pendingOrders.set(storageKey, id);
      }

      const response = await fetch('/api/shop/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, id: pendingOrders.get(storageKey) }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.confirmation !== 'string') throw new Error('Order unconfirmed');

      pendingOrders.delete(storageKey);
      try { sessionStorage.removeItem(storageKey); } catch { /* storage may be unavailable */ }
      bag.clear();
      form.reset();
      status.textContent = `Order request received. Confirmation #${result.confirmation}. Coach JoJo will follow up by email.`;
    } catch {
      status.textContent = 'The shop couldn’t verify that your order was saved. Try again with the same details, or contact CoachJojo@moxievba.com.';
    } finally {
      sending = false;
      form.removeAttribute('aria-busy');
      render();
    }
  });

  render();
})();
