/**
 * Panel de Gestión — Red de Centros del Interior
 * Dirección de Asistencia y Tratamiento - MDS Corrientes
 * Datos en vivo desde Google Sheets vía Apps Script
 */

const API_URL = 'https://script.google.com/macros/s/AKfycbw7nrLrUMk8bEXOL-ejaBuZiug4pP3shjDKUFpC1qml0kvYFFbP4konyV1UhOFTm8rJ2g/exec';

let map = null;
let markersLayer = null;
let regionesLayer = null;
let deptosLayer = null;
let centrosVisibles = [];
let regionesVisibles = true;
let deptosVisibles = false;

// ===================== INIT =====================
document.addEventListener('DOMContentLoaded', async () => {
  mostrarEstadoCarga(true);
  try {
    await cargarDatosDesdeAPI();
  } catch (err) {
    console.error(err);
    // Fallback a datos locales si existen
    if (typeof CENTROS_DATA !== 'undefined') {
      window.CENTROS = JSON.parse(JSON.stringify(CENTROS_DATA));
      console.warn('Usando datos locales de respaldo');
    } else {
      window.CENTROS = [];
      alert('No se pudieron cargar los datos desde la planilla. Verificá la conexión o la implementación del Apps Script.');
    }
  }
  mostrarEstadoCarga(false);
  initMap();
  poblarFiltros(window.CENTROS || []);
  actualizarKPIsGlobales(window.CENTROS || []);
  aplicarFiltros();
  bindEventos();
});

function mostrarEstadoCarga(show) {
  let el = document.getElementById('estadoCarga');
  if (!el) {
    el = document.createElement('div');
    el.id = 'estadoCarga';
    el.className = 'fixed top-4 right-4 z-[9999] bg-sky-600 text-white text-sm font-bold px-4 py-2 rounded-xl shadow-lg';
    el.textContent = 'Cargando datos de la planilla…';
    document.body.appendChild(el);
  }
  el.style.display = show ? 'block' : 'none';
}

// ===================== API =====================
async function cargarDatosDesdeAPI() {
  const res = await fetch(API_URL, { method: 'GET', redirect: 'follow' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Error en API');
  window.CENTROS = json.centros || [];
  return window.CENTROS;
}

async function enviarAltaAPI(payload) {
  const res = await fetch(API_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita preflight CORS en Apps Script
    body: JSON.stringify({ action: 'add', ...payload })
  });
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Error al guardar');
  return json;
}

// ===================== MAPA =====================
function initMap() {
  map = L.map('map', { center: [-28.5, -57.8], zoom: 7, zoomControl: true });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap | MDS Corrientes', maxZoom: 18
  }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
  cargarCapaRegiones();
  cargarCapaDepartamentos();
}

async function cargarCapaRegiones() {
  try {
    const res = await fetch('regiones_sanitarias.json');
    if (!res.ok) return;
    const geojson = await res.json();
    regionesLayer = L.geoJSON(geojson, {
      style: { color: '#0ea5e9', weight: 2, opacity: 0.7, fillOpacity: 0.05, dashArray: '4 4' }
    });
    if (regionesVisibles) regionesLayer.addTo(map);
  } catch (e) { /* opcional */ }
}

async function cargarCapaDepartamentos() {
  try {
    const res = await fetch('corrientes.json');
    if (!res.ok) return;
    const geojson = await res.json();
    deptosLayer = L.geoJSON(geojson, {
      style: { color: '#64748b', weight: 1, opacity: 0.5, fillOpacity: 0.03 },
      onEachFeature: (f, layer) => {
        const name = f.properties?.nam || f.properties?.fna || '';
        if (name) layer.bindTooltip(name, { permanent: false, direction: 'center', className: 'region-label' });
      }
    });
  } catch (e) { /* opcional */ }
}

// ===================== KPIs GLOBALES (FIJOS) =====================
function actualizarKPIsGlobales(centros) {
  const totalCentros = centros.length;
  const totalProf = centros.reduce((s, c) => s + (c.profesionales || 0), 0);
  const totalHoras = centros.reduce((s, c) => s + (c.horas || 0), 0);
  const criticos = centros.filter(c => c.estado === 'critico').length;
  const parciales = centros.filter(c => c.estado === 'parcial').length;
  const promedio = totalCentros > 0 ? (totalProf / totalCentros).toFixed(1) : '0';
  const horasProm = totalCentros > 0 ? Math.round(totalHoras / totalCentros) : 0;

  setText('kpiCentros', totalCentros);
  setText('kpiLocalidades', totalCentros);
  setText('kpiPrestaciones', totalProf);
  setText('kpiPromedio', promedio);
  setText('kpiHoras', totalHoras.toLocaleString('es-AR'));
  setText('kpiHorasProm', horasProm);
  setText('kpiBrechas', criticos);
  setText('kpiParciales', parciales);
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

// ===================== FILTROS =====================
function poblarFiltros(data) {
  const selLoc = document.getElementById('filtroLocalidad');
  const selEsp = document.getElementById('filtroEspecialidad');
  if (!selLoc || !selEsp) return;
  while (selLoc.options.length > 1) selLoc.remove(1);
  while (selEsp.options.length > 1) selEsp.remove(1);

  const localidades = [...new Set(data.map(c => c.localidad))].sort();
  localidades.forEach(loc => {
    const opt = document.createElement('option');
    opt.value = loc; opt.textContent = loc;
    selLoc.appendChild(opt);
  });

  const profesiones = new Set();
  data.forEach(c => (c.staff || []).forEach(p => {
    if (p.profesion && p.profesion !== '-' && p.profesion !== '--------------') profesiones.add(p.profesion.trim());
  }));
  [...profesiones].sort().forEach(prof => {
    const opt = document.createElement('option');
    opt.value = prof; opt.textContent = prof;
    selEsp.appendChild(opt);
  });
}

function aplicarFiltros() {
  const data = window.CENTROS || [];
  const q = (document.getElementById('filtroBusqueda')?.value || '').trim().toLowerCase();
  const loc = document.getElementById('filtroLocalidad')?.value || '';
  const reg = document.getElementById('filtroRegion')?.value || '';
  const esp = document.getElementById('filtroEspecialidad')?.value || '';

  centrosVisibles = data.filter(c => {
    if (loc && c.localidad !== loc) return false;
    if (reg && c.region !== reg) return false;
    if (esp && !(c.staff || []).some(p => p.profesion === esp)) return false;
    if (q) {
      const matchC = (c.localidad || '').toLowerCase().includes(q) || (c.nombre || '').toLowerCase().includes(q);
      const matchP = (c.staff || []).some(p =>
        (p.nombre || '').toLowerCase().includes(q) ||
        (p.profesion || '').toLowerCase().includes(q) ||
        (p.actividad || '').toLowerCase().includes(q)
      );
      if (!matchC && !matchP) return false;
    }
    return true;
  });

  setText('contadorCentros', `${centrosVisibles.length} centro${centrosVisibles.length !== 1 ? 's' : ''}`);
  renderListaCentros(centrosVisibles);
  renderMarcadores(centrosVisibles);
}

// ===================== LISTA =====================
function renderListaCentros(centros) {
  const cont = document.getElementById('listaCentros');
  if (!cont) return;
  cont.innerHTML = '';
  if (!centros.length) {
    cont.innerHTML = '<p class="text-center text-slate-400 text-sm py-8">No hay centros con los filtros seleccionados.</p>';
    return;
  }
  const orden = { critico: 0, parcial: 1, completo: 2 };
  const sorted = [...centros].sort((a, b) => (orden[a.estado] ?? 3) - (orden[b.estado] ?? 3));

  sorted.forEach(c => {
    const badgeClass = c.estado === 'completo' ? 'badge-completo' : c.estado === 'parcial' ? 'badge-parcial' : 'badge-critico';
    const badgeText = c.estado === 'completo' ? 'Equipo Completo' : c.estado === 'parcial' ? 'Cobertura Parcial' : 'Brecha Crítica';
    const colorDot = c.estado === 'completo' ? 'bg-emerald-500' : c.estado === 'parcial' ? 'bg-amber-400' : 'bg-rose-500';

    const card = document.createElement('div');
    card.className = 'rounded-xl border border-slate-200 bg-slate-50/50 p-3 cursor-pointer hover:border-sky-400 hover:bg-white transition';
    card.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full ${colorDot} flex-shrink-0"></span>
            <p class="font-bold text-sm text-slate-900 truncate">${c.localidad}</p>
          </div>
          <p class="text-xs text-slate-500 mt-0.5 truncate">${c.nombre || ''}</p>
          <div class="flex flex-wrap gap-1.5 mt-2">
            <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded ${badgeClass}">${badgeText}</span>
            <span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">${c.profesionales} prof.</span>
            <span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">${c.horas} hs</span>
            ${c.region ? `<span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">Reg. ${c.region}</span>` : ''}
          </div>
        </div>
      </div>`;
    card.addEventListener('click', () => {
      seleccionarCentro(c);
      if (c.lat && c.lng) map.flyTo([c.lat, c.lng], 12, { duration: 0.8 });
    });
    cont.appendChild(card);
  });
}

// ===================== MARCADORES =====================
function renderMarcadores(centros) {
  if (!markersLayer) return;
  markersLayer.clearLayers();
  const iconSalud = L.icon({
    iconUrl: '3304549.png', iconSize: [36, 36], iconAnchor: [18, 36], popupAnchor: [0, -32]
  });

  centros.forEach(c => {
    if (!c.lat || !c.lng) return;
    const marker = L.marker([c.lat, c.lng], { icon: iconSalud });
    const staffPreview = (c.staff || []).slice(0, 5).map(p =>
      `<div style="font-size:0.75rem;margin-top:2px;">• ${p.nombre} <span style="color:#64748b;">(${p.profesion})</span></div>`
    ).join('');
    const more = (c.staff || []).length > 5 ? `<div style="font-size:0.72rem;color:#64748b;margin-top:4px;">+ ${c.staff.length - 5} más...</div>` : '';

    marker.bindPopup(`
      <div style="min-width:240px;">
        <div style="font-size:0.7rem;font-weight:700;color:#0ea5e9;text-transform:uppercase;">Centro ICAP</div>
        <div style="font-size:1.05rem;font-weight:800;color:#0f172a;margin:2px 0 6px;">${c.localidad}</div>
        <div style="font-size:0.78rem;color:#475569;margin-bottom:6px;">${c.nombre || ''}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <span style="font-size:0.7rem;font-weight:700;padding:2px 6px;border-radius:4px;background:${c.estado==='completo'?'#dcfce7':c.estado==='parcial'?'#fef3c7':'#fee2e2'};color:${c.estado==='completo'?'#166534':c.estado==='parcial'?'#92400e':'#991b1b'};">
            ${c.estado==='completo'?'Equipo Completo':c.estado==='parcial'?'Cobertura Parcial':'Brecha Crítica'}
          </span>
          <span style="font-size:0.7rem;font-weight:600;padding:2px 6px;border-radius:4px;background:#e2e8f0;color:#334155;">${c.profesionales} prof.</span>
          <span style="font-size:0.7rem;font-weight:600;padding:2px 6px;border-radius:4px;background:#e2e8f0;color:#334155;">${c.horas} hs/sem</span>
        </div>
        <div style="border-top:1px solid #e2e8f0;padding-top:6px;">
          <div style="font-size:0.72rem;font-weight:700;color:#334155;margin-bottom:2px;">Equipo:</div>
          ${staffPreview}${more}
        </div>
        <button onclick="seleccionarCentroPorId('${c.id}')"
          style="margin-top:10px;width:100%;background:#0ea5e9;color:#fff;border:none;padding:7px;border-radius:6px;font-weight:700;font-size:0.78rem;cursor:pointer;">
          Ver detalle completo
        </button>
      </div>`);
    marker.on('click', () => seleccionarCentro(c));
    markersLayer.addLayer(marker);
  });
}

// ===================== DETALLE =====================
function seleccionarCentro(c) {
  const sec = document.getElementById('detalleCentro');
  if (!sec) return;
  sec.classList.remove('hidden');
  setText('detalleTitulo', c.localidad);
  setText('detalleSubtitulo', `${c.nombre || ''} · ${c.profesionales} profesionales · ${c.horas} hs/semana · Región ${c.region || '—'}`);
  const tbody = document.getElementById('tablaProfesionales');
  tbody.innerHTML = '';
  (c.staff || []).forEach(p => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50';
    tr.innerHTML = `
      <td class="px-3 py-2.5 font-medium text-slate-900">${p.nombre}</td>
      <td class="px-3 py-2.5 text-slate-700">${p.profesion}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs max-w-xs truncate" title="${p.actividad || ''}">${p.actividad || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.dias || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.horario || '—'}</td>
      <td class="px-3 py-2.5 text-slate-600 text-xs">${p.dependencia || '—'}</td>`;
    tbody.appendChild(tr);
  });
  sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function seleccionarCentroPorId(id) {
  const c = (window.CENTROS || []).find(x => x.id === id);
  if (c) seleccionarCentro(c);
}
window.seleccionarCentroPorId = seleccionarCentroPorId;

// ===================== ALTA =====================
function estimarHorasSimple(horario, dias) {
  if (!horario) return 8;
  const h = String(horario).toLowerCase();
  const m = h.match(/(\d+)\s*hs?\s*semanales?/);
  if (m) return parseInt(m[1], 10);
  const rangos = [...h.matchAll(/(\d{1,2})[:\.](\d{2})?\s*a\s*(\d{1,2})[:\.](\d{2})?/g)];
  let horasDia = 0;
  rangos.forEach(r => {
    let h1 = parseInt(r[1], 10), h2 = parseInt(r[3], 10);
    if (h2 < h1) h2 += 12;
    horasDia += Math.max(0, h2 - h1);
  });
  if (horasDia === 0) return 8;
  const d = String(dias || '').toLowerCase();
  let nDias = 3;
  if (d.includes('lunes a viernes')) nDias = 5;
  else if (d.includes('lunes a jueves')) nDias = 4;
  else {
    const names = ['lunes','martes','miercoles','miércoles','jueves','viernes'];
    nDias = names.filter(n => d.includes(n)).length || 3;
  }
  return horasDia * nDias;
}

function recalcularEstado(n) {
  if (n >= 8) return 'completo';
  if (n >= 4) return 'parcial';
  return 'critico';
}

async function guardarAlta(e) {
  e.preventDefault();
  const localidad = document.getElementById('altaLocalidad').value.trim();
  const nombre = document.getElementById('altaNombre').value.trim();
  const profesion = document.getElementById('altaProfesion').value.trim();
  if (!localidad || !nombre || !profesion) return;

  const payload = {
    localidad,
    nombre,
    profesion,
    actividad: document.getElementById('altaActividad').value.trim(),
    dias: document.getElementById('altaDias').value.trim(),
    horario: document.getElementById('altaHorario').value.trim(),
    dependencia: document.getElementById('altaDependencia').value.trim(),
    lugar: document.getElementById('altaLugar').value.trim() || ('Centro ICAP ' + localidad),
    lat: parseFloat(document.getElementById('altaLat').value) || null,
    lng: parseFloat(document.getElementById('altaLng').value) || null,
    region: document.getElementById('altaRegion').value
  };

  const btn = e.target.querySelector('button[type="submit"]');
  if (btn) { btn.disabled = true; btn.textContent = 'Guardando…'; }

  try {
    // 1. Guardar en la planilla
    await enviarAltaAPI(payload);

    // 2. Actualizar en memoria local
    const horas = estimarHorasSimple(payload.horario, payload.dias);
    const id = localidad.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-');
    let centro = (window.CENTROS || []).find(c => c.localidad.toLowerCase() === localidad.toLowerCase());
    const staffItem = {
      nombre: payload.nombre,
      profesion: payload.profesion,
      actividad: payload.actividad,
      dias: payload.dias,
      horario: payload.horario,
      dependencia: payload.dependencia
    };

    if (centro) {
      centro.staff.push(staffItem);
      centro.profesionales = centro.staff.length;
      centro.horas += horas;
      centro.estado = recalcularEstado(centro.profesionales);
      if (payload.lat && payload.lng) { centro.lat = payload.lat; centro.lng = payload.lng; }
      if (payload.region) centro.region = payload.region;
    } else {
      centro = {
        id, localidad,
        nombre: payload.lugar,
        lat: payload.lat, lng: payload.lng,
        region: payload.region || '',
        profesionales: 1, horas,
        estado: recalcularEstado(1),
        staff: [staffItem]
      };
      window.CENTROS.push(centro);
    }

    cerrarModal('modalAlta');
    document.getElementById('formAlta').reset();
    actualizarKPIsGlobales(window.CENTROS);
    poblarFiltros(window.CENTROS);
    aplicarFiltros();
    alert('Registro guardado en la planilla correctamente.');
  } catch (err) {
    console.error(err);
    alert('Error al guardar en la planilla: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Guardar'; }
  }
}

// ===================== IMPORTAR (local + opcional sync) =====================
function parseCSVText(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const sep = lines[0].includes('\t') ? '\t' : ',';
  const rows = lines.map(l => l.split(sep).map(c => c.trim().replace(/^"|"$/g, '')));
  const start = /apellido|nombre|profesion|localidad/i.test(rows[0].join(' ')) ? 1 : 0;
  const result = [];
  for (let i = start; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0]) continue;
    let lat = null, lng = null;
    const coords = (r[7] || '').trim();
    if (coords && coords.includes(',')) {
      const parts = coords.split(',');
      lat = parseFloat(parts[0]); lng = parseFloat(parts[1]);
    }
    result.push({
      nombre: r[0] || '', profesion: r[1] || '', actividad: r[2] || '',
      dias: r[3] || '', horario: r[4] || '', dependencia: r[5] || '',
      localidad: r[6] || '', lat, lng, lugar: r[8] || ''
    });
  }
  return result;
}

function importarDatosLocal(rawList) {
  if (!rawList.length) { alert('No se encontraron filas válidas.'); return; }
  const map = new Map();
  rawList.forEach(p => {
    const loc = p.localidad || 'Sin localidad';
    if (!map.has(loc)) {
      map.set(loc, {
        id: loc.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-'),
        localidad: loc,
        nombre: p.lugar || ('Centro ICAP ' + loc),
        lat: p.lat, lng: p.lng, region: '',
        profesionales: 0, horas: 0, estado: 'critico', staff: []
      });
    }
    const c = map.get(loc);
    c.staff.push({
      nombre: p.nombre, profesion: p.profesion, actividad: p.actividad,
      dias: p.dias, horario: p.horario, dependencia: p.dependencia
    });
    c.horas += estimarHorasSimple(p.horario, p.dias);
    if (p.lat && p.lng) { c.lat = p.lat; c.lng = p.lng; }
    if (p.lugar) c.nombre = p.lugar;
  });
  map.forEach(c => {
    c.profesionales = c.staff.length;
    c.estado = recalcularEstado(c.profesionales);
  });
  window.CENTROS = [...map.values()];
  actualizarKPIsGlobales(window.CENTROS);
  poblarFiltros(window.CENTROS);
  aplicarFiltros();
  cerrarModal('modalImportar');
  alert(`Importados ${rawList.length} registros en ${window.CENTROS.length} centros (solo en esta sesión). Para persistir usá Exportar o cargá directo en la planilla.`);
}

// ===================== EXPORT CSV =====================
function exportarCSV() {
  const centros = window.CENTROS || [];
  const rows = [['APELLIDOS Y NOMBRES','PROFESION','ACTIVIDAD','DIAS','HORARIO','DEPENDENCIA','LOCALIDAD','COORDENADAS','LUGAR']];
  centros.forEach(c => {
    (c.staff || []).forEach(p => {
      const coords = (c.lat && c.lng) ? `${c.lat}, ${c.lng}` : '';
      rows.push([p.nombre, p.profesion, p.actividad, p.dias, p.horario, p.dependencia, c.localidad, coords, c.nombre]);
    });
  });
  const csv = rows.map(r => r.map(cell => {
    const s = String(cell ?? '');
    return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Centros_ICAP_Corrientes_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ===================== MODALES =====================
function abrirModal(id) { document.getElementById(id)?.classList.add('active'); }
function cerrarModal(id) { document.getElementById(id)?.classList.remove('active'); }

// ===================== EVENTOS =====================
function bindEventos() {
  ['filtroBusqueda','filtroLocalidad','filtroRegion','filtroEspecialidad'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const evt = id === 'filtroBusqueda' ? 'input' : 'change';
    el.addEventListener(evt, () => {
      if (id === 'filtroBusqueda') {
        clearTimeout(window._searchTimer);
        window._searchTimer = setTimeout(aplicarFiltros, 220);
      } else aplicarFiltros();
    });
  });

  document.getElementById('btnLimpiarFiltros')?.addEventListener('click', () => {
    document.getElementById('filtroBusqueda').value = '';
    document.getElementById('filtroLocalidad').value = '';
    document.getElementById('filtroRegion').value = '';
    document.getElementById('filtroEspecialidad').value = '';
    aplicarFiltros();
  });

  document.getElementById('btnCerrarDetalle')?.addEventListener('click', () => {
    document.getElementById('detalleCentro')?.classList.add('hidden');
  });

  document.getElementById('btnVerTodo')?.addEventListener('click', () => {
    map?.flyTo([-28.5, -57.8], 7, { duration: 0.9 });
  });

  document.getElementById('btnToggleRegiones')?.addEventListener('click', () => {
    regionesVisibles = !regionesVisibles;
    if (regionesLayer) {
      if (regionesVisibles) map.addLayer(regionesLayer);
      else map.removeLayer(regionesLayer);
    }
  });

  document.getElementById('btnToggleDeptos')?.addEventListener('click', () => {
    deptosVisibles = !deptosVisibles;
    if (deptosLayer) {
      if (deptosVisibles) map.addLayer(deptosLayer);
      else map.removeLayer(deptosLayer);
    }
  });

  // Alta
  document.getElementById('btnAlta')?.addEventListener('click', () => abrirModal('modalAlta'));
  document.getElementById('btnCerrarAlta')?.addEventListener('click', () => cerrarModal('modalAlta'));
  document.getElementById('btnCancelarAlta')?.addEventListener('click', () => cerrarModal('modalAlta'));
  document.getElementById('formAlta')?.addEventListener('submit', guardarAlta);

  // Importar (local)
  document.getElementById('btnImportar')?.addEventListener('click', () => abrirModal('modalImportar'));
  document.getElementById('btnCerrarImportar')?.addEventListener('click', () => cerrarModal('modalImportar'));
  document.getElementById('btnCancelarImportar')?.addEventListener('click', () => cerrarModal('modalImportar'));
  document.getElementById('btnConfirmarImportar')?.addEventListener('click', () => {
    const fileInput = document.getElementById('inputCSV');
    const paste = document.getElementById('pasteExcel')?.value.trim();
    if (fileInput?.files?.length) {
      const reader = new FileReader();
      reader.onload = ev => importarDatosLocal(parseCSVText(ev.target.result));
      reader.readAsText(fileInput.files[0], 'UTF-8');
    } else if (paste) {
      importarDatosLocal(parseCSVText(paste));
    } else {
      alert('Seleccioná un archivo CSV o pegá datos desde Excel.');
    }
  });

  document.getElementById('btnExportCSV')?.addEventListener('click', exportarCSV);

  // Botón refrescar datos desde planilla
  const btnRefresh = document.getElementById('btnRefresh');
  if (btnRefresh) {
    btnRefresh.addEventListener('click', async () => {
      mostrarEstadoCarga(true);
      try {
        await cargarDatosDesdeAPI();
        actualizarKPIsGlobales(window.CENTROS);
        poblarFiltros(window.CENTROS);
        aplicarFiltros();
      } catch (err) {
        alert('Error al refrescar: ' + err.message);
      }
      mostrarEstadoCarga(false);
    });
  }
}
