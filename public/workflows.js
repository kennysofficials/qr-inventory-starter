const UNASSIGNED = 'UNASSIGNED';
const skuKey = value => String(value ?? '').trim().toUpperCase();
const binKey = value => String(value ?? '').trim().toUpperCase() || UNASSIGNED;
const valueFor = (record, key, fallback = 0) => record && Object.hasOwn(record, key) ? record[key] : fallback;
const netOnline = () => navigator.onLine !== false;
const amount = (input, label, min = 0) => {
  const raw = input.value.trim();
  const number = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(number) || number < min)
    throw new Error(label + ' must be a whole number of ' + min + ' or more.');
  return number;
};
const signed = value => value > 0 ? '+' + value : String(value);

function node(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) element.setAttribute(key, val);
  element.append(...children);
  return element;
}

export function initWorkflows({getState, send, getSKU}) {
  const host = document.querySelector('#workflows');
  if (!host) throw new Error('Missing inventory workflows area.');
  if (host.tagName === 'SECTION') host.setAttribute('aria-labelledby', 'workflow-heading');
  const controls = [];
  const skuInputs = new Set();
  const hint = text => node('p', {class:'hint'}, text);
  const action = (text, run, opts = {}) => {
    const button = node('button', {type:'button', ...(opts.primary ? {} : {class:'secondary'})}, text);
    if (run) button.addEventListener('click', run);
    return button;
  };
  const labels = node('datalist', {id:'workflow-skus'});
  const connection = hint('');
  connection.setAttribute('role','status');
  host.replaceChildren(node('h2', {id:'workflow-heading'}, 'Warehouse tasks'), connection, labels);
  const items = () => Array.isArray(getState()?.items) ? getState().items : [];
  const find = value => items().find(row => skuKey(row.sku) === skuKey(value));
  const requireItem = (input, prefix = '') => {
    const item = find(input.value);
    if (!item) throw new Error(prefix + 'enter a SKU from the inventory.');
    return item;
  };
  const field = (parent, text, attrs) => {
    const input = node('input', attrs);
    parent.append(node('label', {}, text, input));
    return input;
  };
  const skuField = (parent, text = 'SKU') => {
    const input = field(parent, text, {type:'text', list:'workflow-skus', maxlength:'24', autocapitalize:'characters', autocomplete:'off'});
    skuInputs.add(input);
    input.addEventListener('input', () => input.dataset.manual = '1');
    return input;
  };
  const binField = (parent, text, list, required = false) => field(parent, text, {type:'text', list:list.id, maxlength:'24', placeholder:required ? 'e.g. AISLE-A2' : 'UNASSIGNED', autocapitalize:'characters', autocomplete:'off'});
  const countField = (parent, text, min) => field(parent, text, {type:'text', inputmode:'numeric', maxlength:'16', placeholder:String(min)});
  const reasonField = parent => field(parent, 'Reason (optional)', {type:'text', maxlength:'120'});
  const withOptional = (payload, key, input) => {
    if (input.value.trim()) payload[key] = input.value.trim();
    return payload;
  };
  const binChoices = (list, source) => {
    const bins = new Set([UNASSIGNED]);
    for (const item of source) for (const key of Object.keys(item.bins || {})) bins.add(key);
    updateOptions(list, [...bins].sort());
  };
  function updateOptions(list, values) {
    const key = JSON.stringify(values);
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    list.replaceChildren(...values.map(value => node('option', {value})));
  }
  let pending = false;
  function panel(title, explanation, build) {
    const details = node('details');
    details.className='workflow-panel';
    if(title==='Receiving')details.dataset.dashTarget='receiving';
    const heading = node('summary', {}, title);
    heading.className='workflow-summary';
    const form = node('form', {novalidate:''});
    const body = node('fieldset', {class:'workflow-body'});
    const formFields = node('div');
    const review = node('div', {hidden:'',class:'workflow-review'});
    const status = node('p', {role:'status', class:'hint'});
    const buttons = node('div', {class:'actions'});
    const preview = node('button', {type:'submit'}, 'Review ' + title.toLowerCase());
    const confirm = action('Confirm ' + title.toLowerCase(), commit, {primary:true});
    const cancel = action('Discard review', () => { discard(); preview.focus(); });
    buttons.append(preview, confirm, cancel);
    body.append(formFields, review, buttons);
    form.append(body, status);
    details.append(heading, hint(explanation), form);
    host.append(details);
    let draft;
    let inFlight = false;
    const workflow = build(formFields, () => { discard(); status.textContent = ''; });
    const ctrl = {
      refresh() {
        workflow.refresh?.();
        body.disabled = pending;
        preview.disabled = !netOnline() || inFlight || !!draft;
        confirm.disabled = !netOnline() || inFlight || !draft;
        cancel.disabled = inFlight;
        confirm.hidden = cancel.hidden = !draft;
        review.hidden = !draft;
      }
    };
    function discard() {
      draft = undefined;
      review.textContent = '';
      ctrl.refresh();
    }
    form.addEventListener('input', () => {
      discard();
      status.textContent = '';
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (pending || draft) return;
      if (!netOnline()) { status.textContent = 'This task needs an internet connection. Your entries are still here.'; return; }
      try {
        draft = workflow.preview();
        review.textContent = draft.text;
        status.textContent = '';
        ctrl.refresh();
        confirm.focus();
      } catch (error) {
        discard();
        status.textContent = error.message;
      }
    });
    async function commit() {
      if (pending || !draft) return;
      if (!netOnline()) { status.textContent = 'You’re offline. Reconnect before confirming.'; return; }
      pending = inFlight = true;
      status.textContent = 'Saving…';
      refresh();
      try {
        await send(draft.payload);
        discard();
        workflow.saved?.();
        status.textContent = workflow.success;
      } catch (error) {
        const message = error?.message || 'Unable to save.';
        const conflict = error?.status === 409 || /stock changed|stale|stocktake conflict|current count|concurren|version mismatch/i.test(message);
        if (conflict && draft.payload.kind === 'stocktake') {
          discard();
          status.textContent = 'Stock changed after review. Nothing was saved. Check the latest stock, then start a new review. ' + message;
        } else {
          status.textContent = message + ' Your entries were kept.';
        }
      } finally {
        pending = inFlight = false;
        refresh();
      }
    }
    controls.push(ctrl);
  }

  panel('Stocktake', 'Count one bin and review the difference before replacing its recorded quantity.', parent => {
    const sku = skuField(parent);
    const list = node('datalist', {id:'stocktake-bins'});
    const bin = binField(parent,'Bin (blank = UNASSIGNED)',list);
    const count = countField(parent,'Count physically present',0);
    const current = hint('');
    current.setAttribute('aria-live','polite');
    parent.append(list,current);
    const reason = reasonField(parent);
    return {
      success:'Stocktake saved.',
      refresh() {
        const item = find(sku.value);
        binChoices(list, item ? [item] : []);
        const line = item ? 'Recorded in ' + binKey(bin.value) + ': ' + valueFor(item.bins, binKey(bin.value)) : 'Select a SKU to see its recorded bin count.';
        if (current.textContent !== line) current.textContent = line;
      },
      preview() {
        const item = requireItem(sku);
        const key = binKey(bin.value);
        const seen = valueFor(item.bins,key);
        const version = valueFor(item.binVersions,key);
        const entered = amount(count,'Physical count');
        return {
          payload:withOptional({kind:'stocktake',sku:item.sku,bin:key,count:entered,expectedCount:seen,expectedVersion:version},'reason',reason),
          text:item.sku + ' · ' + key + '\nRecorded: ' + seen + ' · Counted: ' + entered + ' · Adjustment: ' + signed(entered - seen)
        };
      },
      saved() { count.value = ''; reason.value = ''; }
    };
  });

  panel('Bin transfer', 'Move stock between bins without changing the total. Type a new destination or pick an existing bin.', parent => {
    const sku = skuField(parent);
    const sources = node('datalist', {id:'transfer-from-bins'});
    const destinations = node('datalist', {id:'transfer-to-bins'});
    const from = binField(parent,'From bin (blank = UNASSIGNED)',sources);
    const to = binField(parent,'To bin',destinations,true);
    const quantity = countField(parent,'Quantity to move',1);
    const current = hint('');
    current.setAttribute('aria-live','polite');
    parent.append(sources,destinations,current);
    const reason = reasonField(parent);
    return {
      success:'Transfer saved. Total inventory is unchanged.',
      refresh() {
        const item = find(sku.value);
        binChoices(sources,item ? [item] : []);
        binChoices(destinations,items());
        const line = item ? 'Available in ' + binKey(from.value) + ': ' + valueFor(item.bins,binKey(from.value)) : 'Select a SKU to see how much is available.';
        if (current.textContent !== line) current.textContent = line;
      },
      preview() {
        const item = requireItem(sku);
        if (!to.value.trim()) throw new Error('Enter the destination bin. To move stock into unassigned inventory, enter UNASSIGNED.');
        const fromBin = binKey(from.value), toBin = binKey(to.value);
        if (fromBin === toBin) throw new Error('Choose a different destination bin.');
        const qty = amount(quantity,'Quantity to move',1);
        const available = valueFor(item.bins,fromBin);
        if (qty > available) throw new Error('Only ' + available + ' available in ' + fromBin + '.');
        return {
          payload:withOptional({kind:'transfer',sku:item.sku,fromBin,toBin,quantity:qty},'reason',reason),
          text:item.sku + ' · Move ' + qty + ' from ' + fromBin + ' to ' + toBin + '.\nTotal for this SKU remains ' + item.count + '.'
        };
      },
      saved() { quantity.value = ''; reason.value = ''; }
    };
  });

  panel('Receiving', 'Compare expected and received quantities, then save the complete delivery together. Enter 0 for missing stock.', (parent, invalidate) => {
    const list = node('datalist', {id:'receiving-bins'});
    const rows = node('div');
    const reference = field(parent,'Delivery reference (optional)',{type:'text',maxlength:'60'});
    const reason = reasonField(parent);
    const add = action('Add delivery line', () => { addLine()?.sku.focus(); invalidate(); });
    parent.append(list, rows, node('div', {class:'actions workflow-line-actions'},add));
    const lines = [];
    function syncLineLabels() {
      lines.forEach((line,i) => {
        line.legend.textContent = 'Line ' + (i + 1);
        line.remove.setAttribute('aria-label','Remove line ' + (i + 1));
        line.remove.disabled = lines.length === 1;
      });
      add.disabled = lines.length >= 50;
    }
    function addLine() {
      if (lines.length >= 50) return;
      const row = node('fieldset',{class:'workflow-line'});
      const legend = node('legend');
      row.append(legend);
      const sku = skuField(row);
      if (!lines.length && getSKU()) sku.value = getSKU();
      const bin = binField(row,'Bin (blank = UNASSIGNED)',list);
      const amounts = node('div', {class:'workflow-amounts'});
      const expected = countField(amounts,'Expected',0);
      const received = countField(amounts,'Received',0);
      row.append(amounts);
      const remove = action('Remove line', () => {
        if (lines.length <= 1) return;
        const index = lines.indexOf(line);
        skuInputs.delete(sku);
        lines.splice(index,1);
        row.remove();
        syncLineLabels();
        invalidate();
        (lines[Math.min(index,lines.length - 1)]?.sku ?? add).focus();
      });
      const line = {legend,sku,bin,expected,received,remove};
      row.append(remove);
      lines.push(line);
      rows.append(row);
      syncLineLabels();
      return line;
    }
    addLine();
    return {
      success:'Delivery saved together.',
      refresh() { binChoices(list,items()); },
      preview() {
        const duplicates = new Set();
        const receipt = lines.map((line,i) => {
          const prefix = 'Line ' + (i + 1) + ': ';
          const item = requireItem(line.sku,prefix);
          const bin = binKey(line.bin.value);
          const key = JSON.stringify([item.sku,bin]);
          if (duplicates.has(key)) throw new Error(prefix + 'combine duplicate SKU/bin lines.');
          duplicates.add(key);
          const expected=amount(line.expected,prefix+'expected quantity'),received=amount(line.received,prefix+'received quantity');
          if(!expected&&!received)throw new Error(prefix+'enter an expected or received quantity.');
          return {sku:item.sku,bin,expected,received};
        });
        return {
          payload:withOptional(withOptional({kind:'receive',lines:receipt},'reference',reference),'reason',reason),
          text:receipt.map(line => {
            const delta = line.received - line.expected;
            return line.sku + ' · ' + line.bin + ': ' + line.received + ' of ' + line.expected + ' received' +
              (delta < 0 ? ' (' + -delta + ' missing)' : delta > 0 ? ' (' + delta + ' extra)' : ' (matched)');
          }).join('\n')
        };
      },
      saved() {
        for (const line of lines.splice(0)) skuInputs.delete(line.sku);
        rows.replaceChildren();
        reference.value = reason.value = '';
        addLine();
      }
    };
  });

  function refresh() {
    updateOptions(labels,items().map(item => item.sku));
    if (!pending) {
      for (const input of skuInputs) {
        if (!input.dataset.manual && !input.value && document.activeElement !== input) {
          const next = getSKU() || '';
          if (next) input.value = next;
        }
      }
    }
    const message = netOnline() ? 'These tasks require a connection and aren’t queued offline.' : 'You’re offline. Reconnect to save these tasks. Entries stay here while this page is open.';
    if (connection.textContent !== message) connection.textContent = message;
    controls.forEach(control => control.refresh());
  }
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);
  refresh();
  return {refresh};
}
