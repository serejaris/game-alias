import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { registerHandlers } from '../server/handlers.js';
import { getRoom } from '../server/state.js';

function world() {
  const sent = [];
  const io = { to: (target) => ({ emit: (event, payload) => sent.push({ target, event, payload }) }) };
  const client = (id) => {
    const handlers = {};
    const socket = {
      id,
      on: (event, fn) => { handlers[event] = fn; },
      join: () => {},
      emit: (event, payload) => sent.push({ target: id, event, payload })
    };
    registerHandlers(io, socket);
    return { id, send: (event, ...args) => handlers[event](...args) };
  };
  return { sent, client };
}

function startedRoom(w, prefix) {
  const clients = [1, 2, 3, 4].map((n) => w.client(`${prefix}-${n}`));
  const [host] = clients;
  host.send('create-room', { categories: ['general'], targetScore: 30, roundTime: 30 });
  const code = w.sent.filter((m) => m.event === 'room-created').at(-1).payload.code;
  clients.forEach((c) => c.send('join-room', { code, playerName: c.id, playerSessionId: c.id }));
  [1, 1, 2, 2].forEach((team, i) => host.send('switch-team', { playerId: clients[i].id, team }));
  host.send('start-game');
  return { code, clients };
}

const events = (w, code, name) => w.sent.filter((m) => m.target === code && m.event === name);

describe('players leaving a running game', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['the team whose turn comes next', [2, 3], 1],
    ['the team holding the turn', [0, 1], 2]
  ])('ends the game when %s leaves', (_, leaving, winner) => {
    const w = world();
    const { code, clients } = startedRoom(w, 'a');
    leaving.forEach((i) => clients[i].send('disconnect'));
    expect(() => vi.advanceTimersByTime(120_000)).not.toThrow();
    expect(getRoom(code).phase).toBe('finished');
    expect(events(w, code, 'game-over').map((m) => m.payload.winner)).toEqual([winner]);
  });

  it('keeps playing when the explainer leaves and a teammate stays', () => {
    const w = world();
    const { code, clients } = startedRoom(w, 'b');
    clients[0].send('disconnect');
    expect(() => vi.advanceTimersByTime(120_000)).not.toThrow();
    expect(getRoom(code).phase).not.toBe('finished');
    expect(getRoom(code).turnIndex).toBeGreaterThan(1);
  });

  it('forgets the room when everyone leaves', () => {
    const w = world();
    const { code, clients } = startedRoom(w, 'c');
    clients.forEach((c) => c.send('disconnect'));
    expect(() => vi.advanceTimersByTime(120_000)).not.toThrow();
    expect(getRoom(code)).toBeUndefined();
  });

  it('closes only the broken room when a room timer fails', () => {
    const w = world();
    const broken = startedRoom(w, 'd');
    const healthy = startedRoom(w, 'e');
    getRoom(broken.code).players = null;
    expect(() => vi.advanceTimersByTime(120_000)).not.toThrow();
    expect(getRoom(broken.code)).toBeUndefined();
    expect(getRoom(healthy.code).turnIndex).toBeGreaterThan(1);
  });

  it.each([
    ['guess', []],
    ['skip', []],
    ['create-room', []],
    ['join-room', []],
    ['switch-team', []],
    ['get-categories', []]
  ])('survives a stray %s event', (event, args) => {
    const w = world();
    const stray = w.client(`stray-${event}`);
    expect(() => stray.send(event, ...args)).not.toThrow();
  });
});
