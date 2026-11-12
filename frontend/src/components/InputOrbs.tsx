import { useEffect, useRef, useState, type RefObject } from "react";

interface InputOrbsProps {
  anchorRef: RefObject<HTMLElement | null>;
  active: boolean;
}

interface OrbConfig {
  radius: [number, number]; 
  excursion: number; 
  excursionRadius: [number, number];
  step: [number, number];
  turn: number; 
  duration: [number, number]; 
  speed: [number, number]; 
  maxSpeed: number; 
  maxAccel: number; 
}

const CONFIGS: [OrbConfig, OrbConfig] = [
  { radius: [0.8, 1.05], excursion: 0.12, excursionRadius: [1.1, 1.3], step: [0.3, 0.95], turn: 0.3, duration: [3, 6.5], speed: [0.07, 0.2], maxSpeed: 0.26, maxAccel: 0.18 },
  { radius: [0.9, 1.15], excursion: 0.1, excursionRadius: [1.1, 1.3], step: [0.25, 0.8], turn: 0.4, duration: [4, 8.5], speed: [0.05, 0.15], maxSpeed: 0.2, maxAccel: 0.14 },
];

const FADE_MS = 900;
const LIMIT = 1.35; 
const MIN_HEIGHT = 10;
const RING_MARGIN = 48; 
const MAX_DT = 1 / 30; 
const ARRIVE_GAIN = 1; 
const STEER_TAU = 0.5; 
interface OrbState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  dir: 1 | -1;
  cruise: number;
  timeLeft: number;
}

const range = ([min, max]: [number, number]) => min + Math.random() * (max - min);

function ringRadii(rect: DOMRect) {
  return {
    rx: Math.max(rect.width * 0.5, 1),
    ry: Math.max(rect.height, MIN_HEIGHT) * 0.5 + RING_MARGIN,
  };
}


function pickTarget(s: OrbState, cfg: OrbConfig, rect: DOMRect) {
  const { rx, ry } = ringRadii(rect);
  if (Math.random() < cfg.turn) s.dir = s.dir === 1 ? -1 : 1;

  const angle = Math.atan2(s.y / ry, s.x / rx) + s.dir * range(cfg.step);
  const factor = Math.random() < cfg.excursion ? range(cfg.excursionRadius) : range(cfg.radius);

  s.tx = Math.cos(angle) * rx * factor;
  s.ty = Math.sin(angle) * ry * factor;
  s.cruise = range(cfg.speed);
  s.timeLeft = range(cfg.duration);
}

function createOrb(cfg: OrbConfig, rect: DOMRect): OrbState {
  const { rx, ry } = ringRadii(rect);
  const angle = Math.random() * Math.PI * 2;
  const factor = range(cfg.radius);
  const s: OrbState = {
    x: Math.cos(angle) * rx * factor,
    y: Math.sin(angle) * ry * factor,
    vx: 0,
    vy: 0,
    tx: 0,
    ty: 0,
    dir: Math.random() < 0.5 ? 1 : -1,
    cruise: 0,
    timeLeft: 0,
  };
  pickTarget(s, cfg, rect);
  return s;
}

function clampCenter(center: number, half: number, size: number) {
  return size <= half * 2 ? size / 2 : Math.min(Math.max(center, half), size - half);
}

function viewportSize() {
  return { w: document.documentElement.clientWidth || window.innerWidth, h: window.innerHeight };
}

function viewportBounds(el: HTMLElement, rect: DOMRect) {
  const { w, h } = viewportSize();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const hw = el.offsetWidth / 2;
  const hh = el.offsetHeight / 2;
  return {
    minX: clampCenter(-1e9, hw, w) - cx,
    maxX: clampCenter(1e9, hw, w) - cx,
    minY: clampCenter(-1e9, hh, h) - cy + 100,
    maxY: clampCenter(1e9, hh, h) - cy + 100,
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function constrain(s: OrbState, el: HTMLElement, rect: DOMRect) {
  if (!Number.isFinite(s.x + s.y + s.vx + s.vy)) {
    s.x = s.tx;
    s.y = s.ty;
    s.vx = 0;
    s.vy = 0;
  }

  const { rx, ry } = ringRadii(rect);
  const ax = rx * LIMIT;
  const ay = ry * LIMIT;
  const k = (s.x / ax) ** 2 + (s.y / ay) ** 2;
  if (k > 1) {
    const f = 1 / Math.sqrt(k);
    s.x *= f;
    s.y *= f;
  }

  const b = viewportBounds(el, rect);
  s.x = clamp(s.x, b.minX, b.maxX);
  s.y = clamp(s.y, b.minY, b.maxY);
}

function advance(s: OrbState, cfg: OrbConfig, el: HTMLElement, rect: DOMRect, rawDt: number) {
  const dt = Math.min(Math.max(rawDt, 0), MAX_DT);
  const unit = Math.max(rect.width * 0.5, 1); 

  s.timeLeft -= dt;
  if (s.timeLeft <= 0) pickTarget(s, cfg, rect);

  const bounds = viewportBounds(el, rect);
  const goalX = clamp(s.tx, bounds.minX, bounds.maxX);
  const goalY = clamp(s.ty, bounds.minY, bounds.maxY);

  const dx = goalX - s.x;
  const dy = goalY - s.y;
  const dist = Math.hypot(dx, dy);
  const speed = Math.min(s.cruise * unit, dist * ARRIVE_GAIN) * 4;
  const dvx = dist > 1e-6 ? (dx / dist) * speed : 0;
  const dvy = dist > 1e-6 ? (dy / dist) * speed : 0;

  let accX = (dvx - s.vx) / STEER_TAU;
  let accY = (dvy - s.vy) / STEER_TAU;
  const maxAccel = cfg.maxAccel * unit;
  const acc = Math.hypot(accX, accY);
  if (acc > maxAccel) {
    accX *= maxAccel / acc;
    accY *= maxAccel / acc;
  }

  s.vx += accX * dt;
  s.vy += accY * dt;

  const maxSpeed = cfg.maxSpeed * unit * 100;
  const v = Math.hypot(s.vx, s.vy);
  if (v > maxSpeed) {
    s.vx *= maxSpeed / v;
    s.vy *= maxSpeed / v;
  }

  s.x += s.vx * dt;
  s.y += s.vy * dt;

  constrain(s, el, rect);
}

function place(el: HTMLElement, rect: DOMRect, x: number, y: number) {
  const { w, h } = viewportSize();
  const cx = clampCenter(rect.left + rect.width / 2 + x, el.offsetWidth / 2, w);
  const cy = clampCenter(rect.top + rect.height / 2 + y, el.offsetHeight / 2, h);
  el.style.transform = `translate3d(${cx}px, ${cy}px, 0) translate(-50%, -50%)`;
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export default function InputOrbs({ anchorRef, active }: InputOrbsProps) {
  const reduced = usePrefersReducedMotion();
  const [mounted, setMounted] = useState(active);
  const [shown, setShown] = useState(false);
  const orbOneRef = useRef<HTMLSpanElement>(null);
  const orbTwoRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (active) {
      setMounted(true);
      const frame = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), FADE_MS);
    return () => window.clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    if (!mounted) return;
    const anchor = anchorRef.current;
    const one = orbOneRef.current;
    const two = orbTwoRef.current;
    if (!anchor || !one || !two) return;

    if (reduced) {
      const update = () => {
        const rect = anchor.getBoundingClientRect();
        place(one, rect, -0.36 * rect.width, -0.7 * rect.height);
        place(two, rect, 0.4 * rect.width, 0.8 * rect.height);
      };
      update();
      const observer = new ResizeObserver(update);
      observer.observe(anchor);
      window.addEventListener("resize", update);
      return () => {
        observer.disconnect();
        window.removeEventListener("resize", update);
      };
    }

    const els = [one, two];
    const initialRect = anchor.getBoundingClientRect();
    const orbs = CONFIGS.map((cfg) => createOrb(cfg, initialRect));
    orbs.forEach((s, i) => constrain(s, els[i], initialRect));
    let last = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const rect = anchor.getBoundingClientRect();

      orbs.forEach((s, i) => {
        advance(s, CONFIGS[i], els[i], rect, dt);
        place(els[i], rect, s.x, s.y);
      });

      frame = requestAnimationFrame(tick);
    };

    tick(last);
    return () => cancelAnimationFrame(frame);
  }, [mounted, reduced, anchorRef]);

  if (!mounted) return null;

  return (
    <div className="assistant-orbs" data-visible={shown} aria-hidden="true">
      <span ref={orbOneRef} className="assistant-orb assistant-orb--one" />
      <span ref={orbTwoRef} className="assistant-orb assistant-orb--two" />
    </div>
  );
}