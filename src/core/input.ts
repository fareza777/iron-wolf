export class Input {
  readonly keys = new Set<string>();
  readonly pressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  /** Analog virtual joystick axes for touch/mobile (-1..1). */
  moveX = 0;
  moveY = 0;
  touchSprint = false;
  lmb = false;
  rmb = false;
  rmbPressed = false;
  locked = false;
  enabled = false;
  onUnlock?: () => void;
  onPause?: () => void;
  onSkip?: () => void;
  onCycleWeapon?: () => void;
  readonly qa: boolean;
  readonly touch: boolean;
  private touchBound = false;

  constructor(private canvas: HTMLCanvasElement) {
    const dbg = new URLSearchParams(location.search);
    this.qa = dbg.has('qa');
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0 || coarse;
    this.touch = !dbg.has('desktop') && (dbg.has('touch') || hasTouch);
    document.body.classList.toggle('is-touch', this.touch);

    addEventListener('keydown', (e) => {
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'Tab', 'KeyQ', 'KeyR', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.clearAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clearAll(); });

    addEventListener('mousemove', (e) => {
      if (!this.locked && !this.qa) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (this.touch) return;
      if (this.enabled && !this.locked) this.lock();
      if (e.button === 0) this.lmb = true;
      if (e.button === 2) { this.rmb = true; this.rmbPressed = true; }
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.lmb = false;
      if (e.button === 2) this.rmb = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      const wasLocked = this.locked;
      this.locked = document.pointerLockElement === this.canvas;
      if (wasLocked && !this.locked && this.enabled && !this.qa && !this.touch) this.onUnlock?.();
    });

    // If a hybrid laptop user touches the screen later, seamlessly reveal touch controls
    if (!this.touch && !dbg.has('desktop')) {
      const detectLateTouch = () => {
        if (!document.body.classList.contains('is-touch')) {
          document.body.classList.add('is-touch');
          this.bindTouchUI();
        }
      };
      addEventListener('touchstart', detectLateTouch, { passive: true, once: true });
    }
    this.bindTouchUI();
  }

  private bindTouchUI() {
    if (this.touchBound) return;
    const joyZone = document.getElementById('joy-zone');
    const joyBase = document.getElementById('joy-base') as HTMLElement | null;
    const joyKnob = document.getElementById('joy-knob') as HTMLElement | null;
    const aimZone = document.getElementById('aim-zone');
    if (!joyZone || !joyBase || !joyKnob || !aimZone) return;
    this.touchBound = true;

    const MAX_R = 50;
    let joyId: number | null = null;
    let joyOx = 0, joyOy = 0;

    const resetJoy = () => {
      joyId = null;
      this.moveX = 0;
      this.moveY = 0;
      this.touchSprint = false;
      joyBase.classList.remove('active');
      joyKnob.style.transform = 'translate(-50%, -50%)';
    };

    joyZone.addEventListener('touchstart', (e) => {
      if (!this.enabled || joyId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      e.preventDefault();
      joyId = t.identifier;
      const r = joyZone.getBoundingClientRect();
      joyOx = t.clientX;
      joyOy = t.clientY;
      joyBase.style.left = `${t.clientX - r.left}px`;
      joyBase.style.top = `${t.clientY - r.top}px`;
      joyBase.classList.add('active');
    }, { passive: false });

    joyZone.addEventListener('touchmove', (e) => {
      if (joyId === null) return;
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== joyId) continue;
        e.preventDefault();
        let dx = t.clientX - joyOx;
        let dy = t.clientY - joyOy;
        const dist = Math.hypot(dx, dy);
        if (dist > MAX_R) { dx = (dx / dist) * MAX_R; dy = (dy / dist) * MAX_R; }
        joyKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
        this.moveX = dx / MAX_R;
        this.moveY = -dy / MAX_R;
        this.touchSprint = dist > MAX_R * 0.78;
      }
    }, { passive: false });

    const endJoy = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) if (t.identifier === joyId) resetJoy();
    };
    joyZone.addEventListener('touchend', endJoy, { passive: true });
    joyZone.addEventListener('touchcancel', endJoy, { passive: true });

    // Right-half drag-to-aim camera control
    let aimId: number | null = null;
    let aimX = 0, aimY = 0;
    const AIM_SCALE = 1.75;

    aimZone.addEventListener('touchstart', (e) => {
      if (!this.enabled || aimId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      e.preventDefault();
      aimId = t.identifier;
      aimX = t.clientX;
      aimY = t.clientY;
    }, { passive: false });

    aimZone.addEventListener('touchmove', (e) => {
      if (aimId === null) return;
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== aimId) continue;
        e.preventDefault();
        this.mouseDX += (t.clientX - aimX) * AIM_SCALE;
        this.mouseDY += (t.clientY - aimY) * AIM_SCALE;
        aimX = t.clientX;
        aimY = t.clientY;
      }
    }, { passive: false });

    const endAim = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) if (t.identifier === aimId) aimId = null;
    };
    aimZone.addEventListener('touchend', endAim, { passive: true });
    aimZone.addEventListener('touchcancel', endAim, { passive: true });

    // Action buttons (with aim-while-firing on the FIRE trigger!)
    document.querySelectorAll<HTMLElement>('[data-act]').forEach((btn) => {
      const act = btn.dataset.act!;
      let trackId: number | null = null;
      let lastX = 0, lastY = 0;

      btn.addEventListener('touchstart', (e) => {
        const t = e.changedTouches[0];
        if (!t) return;
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('down');
        if (act === 'pause') { this.onPause?.(); return; }
        if (act === 'skip') { this.onSkip?.(); return; }
        if (!this.enabled) return;
        if (act === 'fire') {
          this.lmb = true;
          trackId = t.identifier;
          lastX = t.clientX;
          lastY = t.clientY;
        } else if (act === 'jet') {
          this.keys.add('Space');
          this.pressed.add('Space');
        } else if (act === 'missile') {
          this.rmb = true;
          this.rmbPressed = true;
        } else if (act === 'laser') {
          this.pressed.add('KeyE');
        } else if (act === 'dash') {
          this.pressed.add('KeyQ');
        } else if (act === 'shield') {
          this.pressed.add('KeyF');
        } else if (act === 'vent') {
          this.pressed.add('KeyR');
        } else if (act === 'strike') {
          this.pressed.add('KeyG');
        } else if (act === 'slam') {
          this.pressed.add('KeyC');
        } else if (act === 'cockpit') {
          this.pressed.add('KeyV');
        } else if (act === 'weapon') {
          this.onCycleWeapon?.();
        }
      }, { passive: false });

      if (act === 'fire') {
        btn.addEventListener('touchmove', (e) => {
          if (trackId === null) return;
          for (const t of Array.from(e.changedTouches)) {
            if (t.identifier !== trackId) continue;
            e.preventDefault();
            this.mouseDX += (t.clientX - lastX) * AIM_SCALE;
            this.mouseDY += (t.clientY - lastY) * AIM_SCALE;
            lastX = t.clientX;
            lastY = t.clientY;
          }
        }, { passive: false });
      }

      const endAct = (e: TouchEvent) => {
        btn.classList.remove('down');
        if (act === 'fire') {
          for (const t of Array.from(e.changedTouches)) if (t.identifier === trackId) trackId = null;
          this.lmb = false;
        } else if (act === 'jet') {
          this.keys.delete('Space');
        } else if (act === 'missile') {
          this.rmb = false;
        }
      };
      btn.addEventListener('touchend', endAct, { passive: true });
      btn.addEventListener('touchcancel', endAct, { passive: true });

      // Also support click on pause / skip / weapon for hybrid touch-mouse tablets
      btn.addEventListener('click', (e) => {
        if (act === 'pause') { e.stopPropagation(); this.onPause?.(); }
        else if (act === 'skip') { e.stopPropagation(); this.onSkip?.(); }
        else if (act === 'weapon' && this.enabled) { e.stopPropagation(); this.onCycleWeapon?.(); }
      });
    });
  }

  clearAll() {
    this.keys.clear();
    this.pressed.clear();
    this.lmb = false;
    this.rmb = false;
    this.rmbPressed = false;
    this.moveX = 0;
    this.moveY = 0;
    this.touchSprint = false;
    document.getElementById('joy-base')?.classList.remove('active');
    document.querySelectorAll('.t-btn.down').forEach((b) => b.classList.remove('down'));
  }

  lock() { if (this.qa || this.touch) return; this.canvas.requestPointerLock?.()?.catch?.(() => {}); }

  down(code: string) { return this.enabled && this.keys.has(code); }
  hit(code: string) { return this.enabled && this.pressed.has(code); }

  endFrame() {
    this.pressed.clear();
    this.rmbPressed = false;
    this.mouseDX = 0;
    this.mouseDY = 0;
  }
}
