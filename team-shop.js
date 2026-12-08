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

  const orderFields = {};
  for (const [name, value] of Object.entries({
    order: '',
    total: '',
    _subject: 'Moxie Team Shop order request',
    _template: 'table',
    _next: 'https://moxievba.com/?shopOrder=submitted#team-shop',
  })) {
    const field = document.createElement('input');
    field.type = 'hidden';
    field.name = name;
    field.value = value;
    form.append(field);
    orderFields[name] = field;
  }

  form.addEventListener('submit', event => {
    if (sending || !bag.size) {
      event.preventDefault();
      return;
    }

    const name = form.elements.namedItem('name');
    if (!name.value.trim()) {
      event.preventDefault();
      status.textContent = 'Please enter your name.';
      name.focus();
      return;
    }

    orderFields.order.value = [...bag.values()].map(line =>
      `${line.name}, adult ${line.size} × ${line.quantity} = ${currency.format(line.price * line.quantity)}`
    ).join('\n');
    orderFields.total.value = total.value;

    sending = true;
    form.setAttribute('aria-busy', 'true');
    status.textContent = 'Sending your order request through FormSubmit…';
    render();
  });

  window.addEventListener('pageshow', event => {
    if (!event.persisted || !sending) return;
    sending = false;
    form.removeAttribute('aria-busy');
    status.textContent = 'If you already submitted the order, check with Coach JoJo before sending it again.';
    render();
  });

  const page = new URL(window.location.href);
  if (page.searchParams.get('shopOrder') === 'submitted') {
    status.textContent = 'Order request received. Coach JoJo will follow up by email.';
    status.tabIndex = -1;
    status.focus();
    page.searchParams.delete('shopOrder');
    window.history.replaceState(window.history.state, '', page);
  }

  render();
})();
