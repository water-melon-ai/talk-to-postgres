import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import OpticalRefractionRuntime from './optical-refraction.jsx';

function RefractionLab() {
  const [ior, setIor] = useState(1.46);
  const [frame, setFrame] = useState(0);
  const [available, setAvailable] = useState(null);

  useEffect(() => {
    const timer = window.setInterval(() => setFrame((value) => (value + 1) % 1000), 3000);
    return () => window.clearInterval(timer);
  }, []);

  const phase = frame * 0.47;
  return <>
    <OpticalRefractionRuntime onStatus={setAvailable} />
    <main className="refraction-lab">
      <div className="refraction-scene" data-scene data-scene-revision={frame}>
        <div className="lab-ambient lab-ambient--violet" />
        <div className="lab-ambient lab-ambient--cyan" />
        <div className="lab-grid" />
        <div className="lab-prism" style={{ transform: `translate(${Math.sin(phase) * 34}px, ${Math.cos(phase) * 20}px) rotate(${20 + frame * 7}deg)` }} />
        <div className="lab-orb" style={{ transform: `translate(${Math.cos(phase) * 30}px, ${Math.sin(phase) * 18}px)` }} />
        <div className="lab-ribbon" style={{ top: `calc(49% + ${Math.sin(phase) * 14}px)`, transform: `rotate(${-9 + Math.cos(phase) * 1.2}deg)` }} />
        <div className="lab-backdrop-word" style={{ transform: `translate(calc(-50% + ${Math.sin(phase) * 16}px), -50%)` }}>REFRACTION</div>
        <div className="lab-copy lab-copy--left">
          <p className="lab-kicker">LIGHT / 01</p>
          <p className="lab-formula">n₁ sin θ₁<br /><span>= n₂ sin θ₂</span></p>
          <p className="lab-note">Snell's law<br />changes the ray direction.</p>
        </div>
        <div className="lab-copy lab-copy--right">
          <p className="lab-kicker">OPTICAL FIELD</p>
          <h1>See the<br /><em>world bend.</em></h1>
          <p className="lab-note">A sampled scene viewed through a curved surface.</p>
        </div>
        <div className="lab-index-tag">BACKGROUND FRAME {String(frame).padStart(3, '0')}</div>

        <section
          className="lab-glass-panel"
          data-liquid-glass
          data-ior={ior.toFixed(2)}
          data-glass-thickness="18"
          data-glass-bulge="110"
          data-background-depth="360"
          data-chromatic="1.1"
          data-corner-radius="36"
          data-bevel-width="42"
          aria-labelledby="glass-title"
        >
          <div className="lab-panel-heading">
            <span className="lab-panel-mark" aria-hidden="true">◈</span>
            <div>
              <p className="lab-kicker">NORTHSTAR OPTICS / LIVE RAY TRACE</p>
              <h2 id="glass-title">Curved glass surface</h2>
            </div>
            <span className={`lab-status ${available === false ? 'is-unavailable' : ''}`} role="status">
              {available === true ? 'WEBGL ACTIVE' : available === false ? 'WEBGL UNAVAILABLE' : 'STARTING WEBGL'}
            </span>
          </div>

          <div className="lab-controls">
            <label htmlFor="ior-control">
              <span>Index of refraction <small>IOR</small></span>
              <output htmlFor="ior-control">{ior.toFixed(2)}</output>
            </label>
            <input
              id="ior-control"
              type="range"
              min="1"
              max="1.8"
              step="0.01"
              value={ior}
              onChange={(event) => setIor(Number(event.target.value))}
              aria-describedby="ior-hint"
            />
            <div className="lab-range-labels"><span>1.00 · no refraction</span><span>1.80 · strong refraction</span></div>
            <p id="ior-hint">Change IOR and watch the colored line and lettering shift through the lens.</p>
          </div>
        </section>

        <footer className="lab-footer">
          <span>REAL BACKGROUND TEXTURE <i /> UPDATED WHEN THE SCENE CHANGES</span>
          <span>MOVE YOUR POINTER OVER THE LENS FOR A SPECULAR HIGHLIGHT</span>
        </footer>
      </div>
    </main>
  </>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><RefractionLab /></React.StrictMode>);
