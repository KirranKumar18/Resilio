// No real database handles, customer payloads, network destinations or global circuit state.
import { randomUUID } from 'node:crypto';
import { dispatch } from './cloud-router.mjs';
import { checkout } from './checkout.mjs';

const zones = ['ap-south-1a', 'ap-south-1b'];
const network = new Map(Object.entries({
  crash: 'ECONNREFUSED', overload: 503, 'bad-release': 200, flapping: 502, limited: 429,
  timeout: 'ETIMEDOUT', reset: 'ECONNRESET', partition: 'EHOSTUNREACH', blackout: 'ENETUNREACH',
}));
const sqlErrors = new Map(Object.entries({
  deadlock: '40P01', serialization: '40001', persistent: '40P01',
  pool: '53300', 'read-only': '25006', full: '53100', 'lost-ack': 'ECONNRESET',
}));

export async function runDrill(scenario, zone) {
  if (!zones.includes(zone) || !(network.has(scenario) || sqlErrors.has(scenario) ||
      ['switch','lag','split-brain','duplicate','conflict'].includes(scenario))) throw new Error('Unknown drill');
  const steps = [];
  const start = performance.now();
  function check(stage, detail, ok = true) {
    steps.push({ stage, detail, ok, ms: Math.round(performance.now() - start) });
    if (!ok) throw new Error('Verification failed');
  }
  try {
    if (network.has(scenario)) await routeDrill(scenario, zone, check);
    else await orderDrill(scenario, zone, check);
  } catch {
    if (steps.at(-1)?.ok !== false) steps.push({ stage:'Stopped', detail:'Unexpected test error. Recovery unverified.', ok:false, ms:Math.round(performance.now()-start) });
  }
  return { scenario, zone, simulated:true, passed:steps.length > 0 && steps.every(s => s.ok), steps };
}

async function routeDrill(scenario, zone, check) {
  const peer = zones.find(z => z !== zone);
  const nodes = [{zone}, {zone:peer}];
  const tracker = new Map();
  const signal = network.get(scenario);
  const both = scenario === 'blackout';
  let impaired = true, sends = 0, probes = 0;
  function response(statusCode, data) {
    return { statusCode, isBase64Encoded:true, body:Buffer.from(JSON.stringify(data)).toString('base64') };
  }
  async function send(node, path) {
    if (path === '/api/health') {
      probes++;
      return response(200, { database:impaired ? 'offline' : 'connected' });
    }
    sends++;
    if (impaired && (node.zone === zone || both)) {
      if (typeof signal === 'string') throw new Error(signal);
      return response(signal, { error:'Unavailable' });
    }
    return response(200, {products:[]});
  }
  const read = () => dispatch(nodes, '/api/products', 'GET', '', {}, true, 2000, send, tracker);
  check('Inject', (both ? 'Both zones' : zone) + ' · ' + (signal === 200 ? 'invalid HTTP 200 payload' : signal));
  const first = await read();
  if (scenario === 'limited') {
    check('Detect', 'HTTP ' + first.reply?.statusCode + ' returned to the caller.', first.reply?.statusCode === 429);
    check('Protect', sends + ' upstream call. No retry across zones.', sends === 1 && tracker.size === 0);
  } else {
    check('Detect', tracker.size + ' unavailable route(s) isolated.', tracker.size === (both ? 2 : 1));
    const second = await read();
    check('Protect', both ? sends + ' calls total. The next request failed fast.' : 'Both catalog requests reached ' + peer + '.',
      both ? !first.reply && !second.reply && sends === 2 : first.zone === peer && second.zone === peer && sends === 3);
    // Advance the isolated circuit's cooldown without sleeping for real time.
    tracker.set(zone, 0);
    const early = await read();
    check('Probe', 'A failed readiness check kept ' + zone + ' out of rotation.', probes === 1 && early.zone !== zone && tracker.has(zone));
  }
  impaired = false;
  for (const key of tracker.keys()) tracker.set(key, 0);
  for (const node of both ? nodes : nodes.slice(0, 1)) {
    const restored = await dispatch([node], '/api/products', 'GET', '', {}, true, 2000, send, tracker);
    check('Verify', node.zone + ' · catalog HTTP ' + restored.reply?.statusCode, restored.zone === node.zone && restored.reply?.statusCode === 200 && !tracker.has(node.zone));
  }
}

async function orderDrill(scenario, zone, check) {
  const primary = new Map(), copy = new Map();
  const target = zones.find(z => z !== zone);
  const queue = [];
  let records = primary, epoch = 1, ready = true, failures = 0, inserts = 0;
  const errorCode = sqlErrors.get(scenario);
  const order = { fullName:'Drill', email:'drill@example.invalid', address:'Test', city:'Mumbai', country:'India',
    postalCode:'400001', shippingMethod:'standard', items:[{productId:'test',variantId:'one',quantity:1}] };
  function fault() {
    failures++;
    throw Object.assign(new Error('Injected fault'), { code:errorCode });
  }
  const db = {
    async query(sql, args) {
      if (scenario === 'pool' && !failures) fault();
      if (sql.includes('FROM orders')) {
        const row = records.get(args[0]);
        return { rowCount:row ? 1 : 0, rows:row ? [row] : [] };
      }
      if (sql.includes('FROM products')) return { rows:[{ data:{id:'test',name:'Sample',price:1,variants:[{id:'one',name:'Sample'}]} }] };
      if (!sql.includes('INSERT INTO orders')) throw new Error('Unexpected query');
      inserts++;
      if (errorCode && scenario !== 'lost-ack' && failures < (scenario === 'persistent' ? 3 : 1)) fault();
      const [, key, request, receipt] = args;
      if (records.has(key)) return { rowCount:0, rows:[] };
      const row = { request:JSON.parse(request), receipt:JSON.parse(receipt) };
      records.set(key, row);
      if (scenario === 'lost-ack' && !failures) fault();
      return { rowCount:1, rows:[row] };
    },
  };
  const save = (key, version = epoch, body = order) => {
    if (!ready || version !== epoch) return null;
    return checkout(db, JSON.stringify(body), key);
  };
  const key = randomUUID();
  if (['switch','lag','split-brain'].includes(scenario)) {
    const seed = randomUUID();
    await save(seed);
    if (scenario !== 'lag') copy.set(seed, primary.get(seed));
    ready = false;
    queue.push(key, randomUUID(), key);
    check('Inject', zone + ' paused. Three pending messages include a duplicate.', !(await save(key)) && primary.size === 1);
    const current = () => [...primary].every(([id,row]) => copy.get(id)?.receipt.orderId === row.receipt.orderId);
    if (scenario === 'lag') {
      check('Detect', 'Promotion blocked because the copy lacks a confirmed receipt.', !current());
      copy.set(seed, primary.get(seed));
    }
    check('Reconcile', 'All confirmed receipts matched before switching.', current());
    records = copy;
    epoch++;
    ready = true;
    check('Fence', 'Rejected a write using the previous writer version.', !(await save(key, 1)) && copy.size === 1);
    const receipts = [];
    while (queue.length) {
      const result = await save(queue[0]);
      if (!result?.body?.orderId) throw new Error('No receipt');
      receipts.push(result.body.orderId);
      queue.shift();
    }
    check('Verify', target + ' · two new receipts, one duplicate, no pending messages.',
      copy.size === 3 && primary.size === 1 && new Set(receipts).size === 2 && receipts[0] === receipts[2] && current());
    return;
  }
  check('Inject', errorCode ? 'Synthetic checkout · ' + errorCode : 'Two deliveries use the same checkout key.');
  let first;
  try { first = await save(key); }
  catch (error) {
    if (!errorCode || error.code !== errorCode) throw error;
    queue.push(key);
  }
  if (queue.length) {
    const committed = scenario === 'lost-ack';
    check('Detect', failures + ' failure(s). ' + records.size + ' committed order(s).',
      failures === (scenario === 'persistent' ? 3 : 1) && records.size === Number(committed));
    check('Hold', 'One message pending. No receipt acknowledged.', !first && queue.length === 1);
    first = await save(queue[0]);
    if (first?.body?.orderId) queue.shift();
  } else if (errorCode) {
    check('Retry', 'Aborted insert retried with the same key.', failures === 1 && inserts === 2 && first.status === 201);
  }
  const conflict = scenario === 'conflict';
  const second = await save(key, epoch, conflict ? {...order,shippingMethod:'express'} : order);
  check('Replay', 'Second delivery returned HTTP ' + second.status + '.', conflict ? second.status === 409 : second.status === 200 && second.body.orderId === first.body.orderId);
  check('Verify', records.size + ' order saved. ' + queue.length + ' pending.', !queue.length && records.size === 1 && records.get(key).receipt.orderId === first.body.orderId);
}
