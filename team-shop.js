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

    const fields = new FormData(form);
    const name = fields.get('name').trim();
    if (!name) {
      status.textContent = 'Please enter your name.';
      form.elements.namedItem('name').focus();
      return;
    }

    const order = [...bag.values()].map(line =>
      `${line.name}, adult ${line.size} × ${line.quantity} = ${currency.format(line.price * line.quantity)}`
    ).join('\n');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    sending = true;
    form.setAttribute('aria-busy', 'true');
    status.textContent = 'Sending your order request…';
    render();

    try {
      const response = await fetch(form.action.replace('formsubmit.co/', 'formsubmit.co/ajax/'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal,
        body: JSON.stringify({
          ...Object.fromEntries(fields),
          name,
          order,
          total: total.value,
          _subject: 'Moxie Team Shop order request',
          _template: 'table',
          _url: 'https://moxievba.com/#team-shop',
        }),
      });
      const result = await response.json();
      if (!response.ok || ![true, 'true'].includes(result?.success)) throw new Error('Order unconfirmed');

      bag.clear();
      form.reset();
      status.textContent = 'Your order request was submitted. Coach JoJo will follow up by email.';
    } catch {
      const email = document.createElement('a');
      const subject = 'Moxie Team Shop — check order request';
      const body = [
        'The shop could not confirm this request. Please check whether it already arrived before processing.',
        '',
        `Name: ${name}`,
        `Email: ${fields.get('email')}`,
        `Team: ${fields.get('team')}`,
        '',
        order,
        `Total: ${total.value}`,
        `Additional requests: ${fields.get('notes')}`,
      ].join('\n');
      email.href = `mailto:CoachJojo@moxievba.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      email.textContent = 'Email Coach JoJo to check your order';
      status.textContent = 'We couldn’t verify whether your order reached Coach JoJo. Your bag is still here. ';
      status.append(email);
    } finally {
      clearTimeout(timeout);
      sending = false;
      form.removeAttribute('aria-busy');
      render();
    }
  });

  render();
})();
