/* =====================================================================
   JORIM Trace — espace administrateur
   Application d'une seule page (sans framework). Données et comptes : Supabase.
   La sécurité est assurée par la base (règles par rôle) : cette interface
   masque seulement ce que l'utilisateur n'a pas le droit de faire.
   ===================================================================== */
'use strict';

const SUPABASE_URL = 'https://kpxqvfnjmeskijnqxkfl.supabase.co';
const CLE_PUBLIQUE = 'sb_publishable_lQD8QzOucWeiNaTQAfxb3g_CAxTNsbV';                  // clé publique (prévue pour être visible)
const URL_PUBLIQUE = 'https://jorim-food.github.io/';      // site public — ne jamais changer (les QR imprimés en dépendent)
const lienQR = lot => URL_PUBLIQUE + '?q=' + lot.code_qr;   // QR unique du lot (lot de 1 = bouteille unique)
const URL_ADMIN = URL_PUBLIQUE + 'admin/';

// Jetons d'invitation / de réinitialisation présents dans l'adresse ?
let DEFINIR_MDP = /type=(invite|recovery)/.test(location.hash);

const sb = supabase.createClient(SUPABASE_URL, CLE_PUBLIQUE);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

let moi = null;            // { id, email, nom, role, actif }
let parametres = {};

const ROLES = { admin: 'Administrateur', production: 'Responsable de production', stock: 'Responsable stock / commercial' };
const TYPES_MVT = { production: 'Production', vente: 'Vente', offert: 'Offert / don', perte: 'Perte / destruction', retrait: 'Retrait du marché', correction: 'Correction d\'inventaire' };
const ALLERGENES = ['Gluten (blé)', 'Œufs', 'Lait', 'Arachides', 'Fruits à coque', 'Soja', 'Sésame', 'Poisson', 'Crustacés', 'Mollusques', 'Céleri', 'Moutarde', 'Lupin', 'Sulfites'];

/* ---------- Droits (miroir des règles de la base) ---------- */
const peut = {
  lots: () => ['admin', 'production'].includes(moi.role),
  statut: () => ['admin', 'production'].includes(moi.role),
  admin: () => moi.role === 'admin',
  mouvements: () => ({
    admin: ['vente', 'offert', 'perte', 'retrait', 'correction'],
    production: ['retrait'],
    stock: ['vente', 'offert', 'perte', 'retrait']
  }[moi.role] || [])
};

/* ---------- Utilitaires ---------- */
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function aujourdhui() { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
function ajouterJours(iso, n) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + Number(n)); return d.toISOString().slice(0, 10); }
function dateFr(iso) { return iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('fr-FR') : '—'; }
function dateHeure(iso) { return iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—'; }
function nb(n) { return Number(n || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 }); }
function joursAvant(iso) { return Math.round((new Date(iso + 'T12:00:00') - new Date(aujourdhui() + 'T12:00:00')) / 864e5); }
function pastilleStatut(s) { return { actif: '<span class="pastille p-actif">Actif</span>', bloque: '<span class="pastille p-bloque">Bloqué</span>', retire: '<span class="pastille p-retire">Retiré</span>' }[s] || s; }
function pastilleDate(lot) {
  const j = joursAvant(lot.date_limite), alerte = Number(parametres.alerte_jours || 30);
  if (j < 0) return ' <span class="pastille p-depasse">Dépassée</span>';
  if (j <= alerte) return ` <span class="pastille p-proche">J-${j}</span>`;
  return '';
}
function toast(msg, ko) { const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (ko ? ' ko' : ''); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, ko ? 6000 : 3000); }
function chargement() { $('#vue').innerHTML = '<div class="charge"><i></i></div>'; }
function messageErreur(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/row-level security|permission denied/i.test(m)) return 'Action non autorisée pour votre rôle.';
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou mot de passe incorrect.';
  if (/duplicate key.*reference/i.test(m)) return 'Cette référence de produit existe déjà.';
  if (/Email not confirmed/i.test(m)) return 'Confirmez d\'abord votre adresse e-mail (lien reçu par e-mail).';
  return m;
}
async function q(promesse) { const { data, error, count } = await promesse; if (error) throw error; return count != null && data == null ? count : data; }
function telecharger(nom, contenu, type) {
  const blob = contenu instanceof Blob ? contenu : new Blob([contenu], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nom;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function exportCSV(nom, lignes, colonnes) {
  const cell = v => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = '\ufeff' + [colonnes.map(c => c[1]).join(';')].concat(lignes.map(l => colonnes.map(c => cell(typeof c[0] === 'function' ? c[0](l) : l[c[0]])).join(';'))).join('\r\n');
  telecharger(nom, csv, 'text/csv;charset=utf-8');
}

/* ---------- Modale ---------- */
function ouvrirModale(html) { $('#modale-contenu').innerHTML = html; $('#modale').hidden = false; const f = $('#modale input:not([type=hidden]),#modale select,#modale textarea'); if (f && window.innerWidth > 860) f.focus(); }
function fermerModale() { $('#modale').hidden = true; $('#modale-contenu').innerHTML = ''; }
$('#modale .fermer').onclick = fermerModale;
$('#modale').addEventListener('click', e => { if (e.target.id === 'modale') fermerModale(); });
function formulaire(form, action) {
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); const err = form.querySelector('.erreur');
    if (err) err.remove();
    btn.disabled = true;
    try { await action(Object.fromEntries(new FormData(form)), form); }
    catch (x) { form.insertAdjacentHTML('afterbegin', `<div class="erreur">${esc(messageErreur(x))}</div>`); }
    finally { btn.disabled = false; }
  });
}

/* =====================================================================
   Authentification
   ===================================================================== */
function ecranAuth(mode, info) {
  $('#app').hidden = true; $('#ecran-auth').hidden = false;
  const c = $('#auth-contenu');
  const msg = info ? `<div class="succes">${esc(info)}</div>` : '';
  if (mode === 'mdp') {
    c.innerHTML = `${msg}<p>Choisissez votre mot de passe (8 caractères minimum).</p>
      <form id="f"><div class="champ"><label>Nouveau mot de passe</label><input name="mdp" type="password" minlength="8" required autocomplete="new-password"></div>
      <div class="champ"><label>Confirmer</label><input name="mdp2" type="password" minlength="8" required autocomplete="new-password"></div>
      <button class="btn btn-or btn-plein" type="submit">Enregistrer le mot de passe</button></form>`;
    formulaire($('#f'), async d => {
      if (d.mdp !== d.mdp2) throw new Error('Les deux mots de passe ne correspondent pas.');
      const { error } = await sb.auth.updateUser({ password: d.mdp }); if (error) throw error;
      DEFINIR_MDP = false; history.replaceState(null, '', location.pathname); demarrer();
    });
  } else if (mode === 'oubli') {
    c.innerHTML = `${msg}<p>Indiquez votre e-mail : vous recevrez un lien pour choisir un nouveau mot de passe.</p>
      <form id="f"><div class="champ"><label>E-mail</label><input name="email" type="email" required autocomplete="email"></div>
      <button class="btn btn-or btn-plein" type="submit">Envoyer le lien</button></form>
      <p style="margin-top:14px;text-align:center"><button class="lien" data-m="connexion">Retour à la connexion</button></p>`;
    formulaire($('#f'), async d => {
      const { error } = await sb.auth.resetPasswordForEmail(d.email, { redirectTo: URL_ADMIN }); if (error) throw error;
      ecranAuth('connexion', 'Si ce compte existe, un e-mail vient d\'être envoyé.');
    });
  } else if (mode === 'demande') {
    c.innerHTML = `${msg}<p>Créez votre compte. Un administrateur JORIM devra ensuite l'activer et vous attribuer un rôle.</p>
      <form id="f"><div class="champ"><label>Nom complet</label><input name="nom" required autocomplete="name"></div>
      <div class="champ"><label>E-mail</label><input name="email" type="email" required autocomplete="email"></div>
      <div class="champ"><label>Mot de passe (8 caractères minimum)</label><input name="mdp" type="password" minlength="8" required autocomplete="new-password"></div>
      <button class="btn btn-or btn-plein" type="submit">Demander un accès</button></form>
      <p style="margin-top:14px;text-align:center"><button class="lien" data-m="connexion">J'ai déjà un compte</button></p>`;
    formulaire($('#f'), async d => {
      const { error } = await sb.auth.signUp({ email: d.email, password: d.mdp, options: { data: { nom: d.nom }, emailRedirectTo: URL_ADMIN } });
      if (error) throw error;
      ecranAuth('connexion', 'Demande enregistrée. Confirmez votre e-mail si un message vous est envoyé, puis attendez l\'activation par un administrateur.');
    });
  } else {
    c.innerHTML = `${msg}<form id="f"><div class="champ"><label>E-mail</label><input name="email" type="email" required autocomplete="username"></div>
      <div class="champ"><label>Mot de passe</label><input name="mdp" type="password" required autocomplete="current-password"></div>
      <button class="btn btn-or btn-plein" type="submit">Se connecter</button></form>
      <p style="margin-top:14px;text-align:center;font-size:13.5px"><button class="lien" data-m="oubli">Mot de passe oublié ?</button> · <button class="lien" data-m="demande">Demander un accès</button></p>`;
    formulaire($('#f'), async d => {
      const { error } = await sb.auth.signInWithPassword({ email: d.email, password: d.mdp }); if (error) throw error;
      demarrer();
    });
  }
  $$('[data-m]', c).forEach(b => b.onclick = () => ecranAuth(b.dataset.m));
}

async function demarrer() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return ecranAuth('connexion');
  if (DEFINIR_MDP) return ecranAuth('mdp');
  const { data: p } = await sb.from('profils').select('*').eq('id', session.user.id).maybeSingle();
  if (!p || !p.actif) {
    await sb.auth.signOut();
    return ecranAuth('connexion', 'Votre compte est en attente d\'activation par un administrateur JORIM.');
  }
  moi = p;
  try { (await q(sb.from('parametres').select('cle,valeur'))).forEach(r => parametres[r.cle] = r.valeur); } catch (e) { }
  $('#ecran-auth').hidden = true; $('#app').hidden = false;
  $('#moi').innerHTML = `<b>${esc(moi.nom || moi.email)}</b>${esc(ROLES[moi.role])}`;
  construireMenu();
  if (!location.hash.startsWith('#/')) location.hash = '#/tableau'; else router();
}
$('#deconnexion').onclick = async () => { await sb.auth.signOut(); moi = null; location.hash = ''; ecranAuth('connexion'); };

/* =====================================================================
   Navigation
   ===================================================================== */
const PAGES = [
  ['tableau', '📊', 'Tableau de bord', () => true, vueTableau],
  ['lots', '🏷️', 'Lots', () => true, vueLots],
  ['stocks', '📦', 'Stocks', () => true, vueStocks],
  ['historique', '🕘', 'Historique', () => true, vueHistorique],
  ['rapports', '📑', 'Rapports', () => true, vueRapports],
  ['utilisateurs', '👥', 'Utilisateurs', () => peut.admin(), vueUtilisateurs],
  ['parametres', '⚙️', 'Paramètres', () => peut.admin(), vueParametres],
];
function construireMenu() {
  $('#nav').innerHTML = PAGES.filter(p => p[3]()).map(p => `<a href="#/${p[0]}" data-p="${p[0]}"><span class="i">${p[1]}</span><span>${p[2]}</span></a>`).join('');
}
async function router() {
  if (!moi) return;
  const [, page, id] = location.hash.split('/');
  const def = PAGES.find(p => p[0] === page && p[3]()) || PAGES[0];
  $$('#nav a').forEach(a => a.classList.toggle('actif', a.dataset.p === def[0]));
  $('#titre').textContent = def[2]; $('#actions-titre').innerHTML = '';
  chargement(); window.scrollTo(0, 0);
  try { await def[4](id); }
  catch (e) { $('#vue').innerHTML = `<div class="carte erreur">${esc(messageErreur(e))}</div>`; }
}
window.addEventListener('hashchange', router);


/* =====================================================================
   Tableau de bord
   ===================================================================== */
async function vueTableau() {
  const alerte = Number(parametres.alerte_jours || 30);
  const [stocks, hist] = await Promise.all([
    q(sb.from('stock_lots').select('*').order('date_limite')),
    q(sb.from('historique').select('quand,auteur_email,action,table_nom,objet').order('id', { ascending: false }).limit(10)),
  ]);
  const nbProduits = new Set(stocks.map(l => l.produit)).size;
  const somme = k => stocks.reduce((s, l) => s + Number(l[k] || 0), 0);
  const proches = stocks.filter(l => l.statut === 'actif' && Number(l.disponible) > 0 && joursAvant(l.date_limite) <= alerte);
  const bloques = stocks.filter(l => l.statut !== 'actif');
  $('#vue').innerHTML = `
    <div class="moi-mobile">Connecté : <b>${esc(moi.nom || moi.email)}</b> (${esc(ROLES[moi.role])}) · <button class="lien" onclick="document.getElementById('deconnexion').click()">Se déconnecter</button></div>
    <div class="kpis">
      <div class="kpi"><b>${nbProduits}</b><span>Produits différents</span></div>
      <div class="kpi"><b>${stocks.length}</b><span>Lots enregistrés</span></div>
      <div class="kpi"><b>${nb(somme('produit_qte'))}</b><span>Quantité produite</span></div>
      <div class="kpi ok"><b>${nb(somme('disponible'))}</b><span>Quantité disponible</span></div>
      <div class="kpi"><b>${nb(somme('vendu'))}</b><span>Quantité vendue</span></div>
      <div class="kpi alerte"><b>${proches.length}</b><span>Lots à date proche (${alerte} j)</span></div>
      <div class="kpi danger"><b>${bloques.length}</b><span>Lots bloqués / retirés</span></div>
    </div>
    <div class="deux">
      <div class="carte"><h2>⏰ Dates proches ou dépassées</h2>${tableLotsCourts(proches, 'Aucun lot en stock n\'approche de sa date.')}</div>
      <div class="carte"><h2>⛔ Lots bloqués ou retirés</h2>${tableLotsCourts(bloques, 'Aucun lot bloqué ou retiré.')}</div>
    </div>
    <div class="carte"><h2>🕘 Dernières opérations</h2>${tableHistorique(hist)}</div>`;
  $$('#vue tr[data-lot]').forEach(tr => tr.onclick = () => location.hash = '#/lots/' + tr.dataset.lot);
}
function tableLotsCourts(lots, vide) {
  if (!lots.length) return `<div class="vide">${vide}</div>`;
  return `<div class="table-wrap"><table><tr><th>Lot</th><th>Produit</th><th>Date limite</th><th class="num">Dispo.</th></tr>
    ${lots.slice(0, 8).map(l => `<tr class="clic" data-lot="${l.lot_id}"><td class="code">${esc(l.numero)}</td><td>${esc(l.produit)}</td><td>${dateFr(l.date_limite)}${pastilleDate(l)} ${l.statut !== 'actif' ? pastilleStatut(l.statut) : ''}</td><td class="num">${nb(l.disponible)}</td></tr>`).join('')}</table></div>`;
}
function tableHistorique(h) {
  if (!h.length) return '<div class="vide">Aucune opération.</div>';
  return `<div class="table-wrap"><table><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Concerne</th></tr>
    ${h.map((x, i) => `<tr ${x.avant || x.apres ? `class="clic" data-h="${i}"` : ''}><td style="white-space:nowrap">${dateHeure(x.quand)}</td><td>${esc(x.auteur_email || 'système')}</td><td>${esc(x.action)} <small style="color:var(--doux)">(${esc({ lots: 'lot', produits: 'produit', mouvements_stock: 'stock', parametres: 'paramètre', profils: 'utilisateur' }[x.table_nom] || x.table_nom)})</small></td><td class="code">${esc(x.objet || '')}</td></tr>`).join('')}</table></div>`;
}

/* =====================================================================
   Lots
   ===================================================================== */
async function vueLots(id) {
  if (id) return vueLot(id);
  const stocks = await q(sb.from('stock_lots').select('*').order('lot_id', { ascending: false }));
  const noms = [...new Set(stocks.map(x => x.produit))].sort();
  if (peut.lots()) $('#actions-titre').innerHTML = '<button class="btn btn-or" id="nouveau">+ Nouveau lot</button>';
  $('#vue').innerHTML = `<div class="carte">
    <div class="filtres"><input id="f-texte" placeholder="🔎 Rechercher un numéro de lot"><select id="f-produit"><option value="">Tous les produits</option>${noms.map(n => `<option>${esc(n)}</option>`).join('')}</select>
      <select id="f-statut"><option value="">Tous les statuts</option><option value="actif">Actifs</option><option value="bloque">Bloqués</option><option value="retire">Retirés</option><option value="proche">Date proche / dépassée</option></select></div>
    <div class="table-wrap"><table id="t-lots"></table></div></div>`;
  const dessiner = () => {
    const t = $('#f-texte').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), pr = $('#f-produit').value, st = $('#f-statut').value;
    const alerte = Number(parametres.alerte_jours || 30);
    const l = stocks.filter(x => (!t || x.numero.replace(/[^A-Z0-9]/g, '').includes(t)) && (!pr || x.produit === pr)
      && (!st || (st === 'proche' ? joursAvant(x.date_limite) <= alerte : x.statut === st)));
    $('#t-lots').innerHTML = `<tr><th>N° de lot</th><th>Produit</th><th>Fabriqué le</th><th>Date limite</th><th class="num">Produit</th><th class="num">Disponible</th><th>Statut</th></tr>` +
      (l.map(x => `<tr class="clic" data-lot="${x.lot_id}"><td class="code">${esc(x.numero)}${Number(x.produit_qte) === 1 ? ' <span class="pastille p-inactif">unité</span>' : ''}</td><td>${esc(x.produit)}</td><td>${dateFr(x.date_fabrication)}</td><td>${dateFr(x.date_limite)}${pastilleDate(x)}</td><td class="num">${nb(x.produit_qte)}</td><td class="num"><b>${nb(x.disponible)}</b> <small>${esc(x.unite)}</small></td><td>${pastilleStatut(x.statut)}</td></tr>`).join('')
        || '<tr><td colspan="7" class="vide">Aucun lot.</td></tr>');
    $$('#t-lots tr[data-lot]').forEach(tr => tr.onclick = () => location.hash = '#/lots/' + tr.dataset.lot);
  };
  ['f-texte', 'f-produit', 'f-statut'].forEach(i => $('#' + i).oninput = dessiner);
  dessiner();
  if ($('#nouveau')) $('#nouveau').onclick = formNouveauLot;
}


/* Champs « produit » saisis dans chaque lot (vente uniquement par lot) */
function champsProduit(v) {
  const autres = (v.allergenes || []).filter(a => !ALLERGENES.includes(a)).join(', ');
  return `
    <div class="champ"><label>Nom du produit *</label><input name="nom_produit" required value="${esc(v.nom_produit)}" placeholder="Les Cascroutes"></div>
    <div class="champ"><label>Poids net / volume</label><div style="display:flex;gap:8px"><input name="contenance" type="number" step="any" min="0" value="${esc(v.contenance)}"><select name="unite_contenance" style="width:100px">${['L', 'cl', 'ml', 'kg', 'g', 'pièce(s)'].map(u => `<option ${u === v.unite_contenance ? 'selected' : ''}>${u}</option>`).join('')}</select></div></div>
    <div class="champ large"><label>Description</label><textarea name="description">${esc(v.description)}</textarea></div>
    <div class="champ large"><label>Ingrédients</label><textarea name="ingredients">${esc(v.ingredients)}</textarea></div>
    <div class="champ large"><label>Allergènes</label><div class="cases">${ALLERGENES.map(a => `<label><input type="checkbox" name="al" value="${esc(a)}" ${(v.allergenes || []).includes(a) ? 'checked' : ''}>${esc(a)}</label>`).join('')}</div>
      <input name="autres" value="${esc(autres)}" placeholder="Autres allergènes (séparés par des virgules)" style="margin-top:8px"></div>
    <div class="champ large"><label>Conditions de conservation</label><textarea name="conservation">${esc(v.conservation)}</textarea></div>
    <div class="champ large"><label>Photo du produit</label><div style="display:flex;gap:12px;align-items:center">${v.photo_url ? `<img src="${esc(v.photo_url)}" alt="" style="width:60px;height:60px;border-radius:50%;object-fit:cover;border:2px solid var(--or)">` : ''}<input name="photo" type="file" accept="image/*"></div><div class="aide">Laissez vide pour garder la photo actuelle.</div></div>`;
}
async function lireChampsProduit(d, form, ancien) {
  const r = {
    nom_produit: d.nom_produit.trim(), description: d.description || null,
    contenance: d.contenance ? Number(d.contenance) : null, unite_contenance: d.unite_contenance,
    ingredients: d.ingredients || null, conservation: d.conservation || null,
    allergenes: $$('input[name=al]:checked', form).map(i => i.value).concat(String(d.autres || '').split(',').map(x => x.trim()).filter(Boolean)),
    photo_url: (ancien && ancien.photo_url) || null
  };
  const fichier = form.photo.files[0];
  if (fichier) {
    if (fichier.size > 3e6) throw new Error('Photo trop lourde (3 Mo maximum).');
    const chemin = 'lot-' + Date.now() + '.' + ((fichier.name.split('.').pop() || 'jpg').toLowerCase());
    const { error } = await sb.storage.from('produits').upload(chemin, fichier, { contentType: fichier.type });
    if (error) throw error;
    r.photo_url = sb.storage.from('produits').getPublicUrl(chemin).data.publicUrl;
  }
  return r;
}
const MODELE_LOT = { nom_produit: 'Les Cascroutes', contenance: 1, unite_contenance: 'L', description: 'Petits cailloux croustillants à l\'extérieur, fondants à l\'intérieur.',
  ingredients: 'Blé, œufs, lait.', allergenes: ['Gluten (blé)', 'Œufs', 'Lait'], conservation: 'Endroit frais et sec.', photo_url: URL_PUBLIQUE + 'photo.webp', unite: 'bouteille' };

async function formNouveauLot() {
  // Les informations du dernier lot sont reprises : il suffit de les ajuster
  const dernier = (await q(sb.from('lots').select('nom_produit,description,contenance,unite_contenance,ingredients,allergenes,conservation,photo_url,unite,type_date').order('id', { ascending: false }).limit(1)))[0] || MODELE_LOT;
  const prefixe = parametres.prefixe_lot || 'JOR';
  ouvrirModale(`<h2>Nouveau lot</h2>
  <p class="aide" style="margin-top:-8px">Les informations du produit sont reprises du dernier lot : vérifiez-les et modifiez si besoin.</p>
  <form id="fl"><div class="grille">
    <div class="champ"><label>Date de fabrication *</label><input name="date_fabrication" type="date" required value="${aujourdhui()}" max="${aujourdhui()}"></div>
    <div class="champ"><label>Numéro attribué</label><input id="apercu" disabled><div class="aide">Numéro et QR code unique attribués automatiquement.</div></div>
    <div class="champ"><label>Type de date</label><select name="type_date"><option value="DDM" ${dernier.type_date !== 'DLC' ? 'selected' : ''}>DDM — à consommer de préférence avant</option><option value="DLC" ${dernier.type_date === 'DLC' ? 'selected' : ''}>DLC — à consommer jusqu'au</option></select></div>
    <div class="champ"><label>Date limite *</label><input name="date_limite" type="date" required><div class="aide">Proposée : fabrication + 3 mois.</div></div>
    <div class="champ"><label>Nombre de bouteilles / unités *</label><input name="quantite_produite" type="number" min="1" step="1" required placeholder="30"><div class="aide">Bouteille unique : saisissez 1.</div></div>
    <div class="champ"><label>Unité</label><input name="unite" value="${esc(dernier.unite || 'bouteille')}" list="unites" required><datalist id="unites"><option>bouteille</option><option>sachet</option><option>pot</option><option>carton</option><option>unité</option></datalist></div>
    ${champsProduit(dernier)}
    <div class="champ"><label>Recette / version</label><input name="recette_version" placeholder="ex. Recette v2"></div>
    <div class="champ"></div>
    <div class="champ large"><label>Informations complémentaires <small>(visibles par les clients)</small></label><textarea name="infos_publiques"></textarea></div>
    <div class="champ large"><label>Observations internes <small>(jamais visibles par les clients)</small></label><textarea name="observations"></textarea></div>
  </div><div class="pied-modale"><button type="button" class="btn btn-clair" onclick="fermerModale()">Annuler</button><button class="btn btn-or" type="submit">Créer le lot</button></div></form>`);
  const f = $('#fl');
  const maj = () => {
    const d = new Date(f.date_fabrication.value + 'T12:00:00'); d.setMonth(d.getMonth() + 3);
    f.date_limite.value = d.toISOString().slice(0, 10);
    $('#apercu').value = `${prefixe}-${f.date_fabrication.value.replace(/-/g, '')}-…`;
  };
  f.date_fabrication.onchange = maj; maj();
  formulaire(f, async (d, form) => {
    const infos = await lireChampsProduit(d, form, dernier);
    const r = await q(sb.from('lots').insert(Object.assign(infos, {
      date_fabrication: d.date_fabrication, date_limite: d.date_limite, type_date: d.type_date,
      quantite_produite: Number(d.quantite_produite), unite: d.unite.trim(), recette_version: d.recette_version || null,
      infos_publiques: d.infos_publiques || null, observations: d.observations || null
    })).select().single());
    fermerModale(); location.hash = '#/lots/' + r.id; setTimeout(() => lotCree(r), 600);
  });
}

function lotCree(lot) {
  const n = Math.ceil(lot.quantite_produite);
  ouvrirModale(`<h2>✅ Lot ${esc(lot.numero)} enregistré</h2>
    <p>Ses <b>${n} étiquettes</b> (bouteilles 001 à ${String(n).padStart(3, '0')}) portent son QR code unique. Téléchargez-les maintenant pour les imprimer et les coller sur les bouteilles du lot.</p>
    <div class="etq-apercu" style="margin:12px 0">${etiquetteHTML(lot, 1, n)}</div>
    <div class="pied-modale"><button type="button" class="btn btn-clair" onclick="fermerModale()">Plus tard</button><button class="btn btn-or" id="lc-pdf">⬇️ Télécharger les étiquettes (PDF)</button></div>`);
  $('#lc-pdf').onclick = async e => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'Préparation du PDF…';
    try { await telechargerEtiquettesPDF(lot, 1, n, n); fermerModale(); toast('Étiquettes téléchargées.'); } catch (x) { toast(messageErreur(x), true); fermerModale(); } };
}

async function vueLot(id) {
  const [lot, stock, mvts] = await Promise.all([
    q(sb.from('lots').select('*').eq('id', id).single()),
    q(sb.from('stock_lots').select('*').eq('lot_id', id).single()),
    q(sb.from('mouvements_stock').select('*').eq('lot_id', id).order('id', { ascending: false })),
  ]);
  const p = { nom: lot.nom_produit, photo_url: lot.photo_url };
  $('#titre').textContent = 'Lot ' + lot.numero;
  const act = [`<a class="btn btn-clair" href="${lienQR(lot)}" target="_blank" rel="noopener">👁️ Vue client</a>`,
    `<button class="btn btn-clair" id="b-etq">🖨️ Étiquettes</button>`];
  if (peut.mouvements().length && lot.statut !== 'retire') act.push('<button class="btn btn-or" id="b-mvt">+ Mouvement de stock</button>');
  $('#actions-titre').innerHTML = act.join('');
  const boutonsStatut = !peut.statut() ? '' : lot.statut === 'actif'
    ? '<button class="btn btn-orange" data-s="bloque">⚠️ Bloquer le lot</button> <button class="btn btn-rouge" data-s="retire">⛔ Retirer du marché</button>'
    : '<button class="btn btn-vert" data-s="actif">✅ Réactiver le lot</button>';
  $('#vue').innerHTML = `<a class="retour" href="#/lots">← Tous les lots</a>
  ${lot.statut !== 'actif' ? `<div class="carte" style="border-left:4px solid ${lot.statut === 'retire' ? 'var(--rouge)' : 'var(--orange)'}"><b>${lot.statut === 'retire' ? '⛔ Lot retiré du marché' : '⚠️ Lot bloqué'}</b><br><span style="color:var(--doux)">Message affiché aux clients :</span> ${esc(lot.motif_statut)}</div>` : ''}
  <div class="carte"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px">
    <div class="produit-mini">${p.photo_url ? `<img src="${esc(p.photo_url)}" alt="">` : ''}<div><h2 style="margin:0">${esc(p.nom)}</h2><span style="font-size:13px;color:var(--doux)">${lot.contenance ? nb(lot.contenance) + ' ' + esc(lot.unite_contenance || '') : ''}</span></div></div>
    <div>${pastilleStatut(lot.statut)}${pastilleDate(lot)}</div></div>
    <dl class="info-lot">
      <div><dt>N° de lot</dt><dd class="code">${esc(lot.numero)}</dd></div>
      <div><dt>Fabriqué le</dt><dd>${dateFr(lot.date_fabrication)}</dd></div>
      <div><dt>${lot.type_date === 'DLC' ? 'DLC' : 'DDM'}</dt><dd>${dateFr(lot.date_limite)}</dd></div>
      <div><dt>Recette</dt><dd>${esc(lot.recette_version || '—')}</dd></div>
      <div><dt>Créé le</dt><dd>${dateHeure(lot.cree_le)}</dd></div>
    </dl>
    ${lot.description ? `<p><b>Description :</b> ${esc(lot.description)}</p>` : ''}
    ${lot.ingredients ? `<p><b>Ingrédients :</b> ${esc(lot.ingredients)}</p>` : ''}
    ${(lot.allergenes || []).length ? `<p><b>Allergènes :</b> ${esc(lot.allergenes.join(', '))}</p>` : ''}
    ${lot.conservation ? `<p><b>Conservation :</b> ${esc(lot.conservation)}</p>` : ''}
    ${lot.infos_publiques ? `<p><b>Infos clients :</b> ${esc(lot.infos_publiques)}</p>` : ''}
    ${lot.observations ? `<p><b>Observations internes :</b> ${esc(lot.observations)}</p>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${peut.lots() ? '<button class="btn btn-clair" id="b-modif">✏️ Modifier</button>' : ''} ${boutonsStatut}</div>
  </div>
  <div class="kpis">
    <div class="kpi"><b>${nb(stock.produit_qte)}</b><span>Produit (${esc(lot.unite)})</span></div>
    <div class="kpi ok"><b>${nb(stock.disponible)}</b><span>Disponible</span></div>
    <div class="kpi"><b>${nb(stock.vendu)}</b><span>Vendu</span></div>
    <div class="kpi"><b>${nb(stock.offert)}</b><span>Offert</span></div>
    <div class="kpi alerte"><b>${nb(stock.perdu)}</b><span>Perdu / détruit</span></div>
    <div class="kpi danger"><b>${nb(stock.retire)}</b><span>Retiré du marché</span></div>
    ${Number(stock.corrige) ? `<div class="kpi"><b>${nb(stock.corrige)}</b><span>Corrections</span></div>` : ''}
  </div>
  <div class="carte"><h2>Étiquette du lot</h2>
    <div class="etq-apercu">${etiquetteHTML(lot, 1, Math.ceil(lot.quantite_produite))}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"><button class="btn btn-or" id="b-pdf">⬇️ Télécharger les étiquettes (PDF)</button><button class="btn btn-clair" id="b-etq2">🖨️ Imprimer / choisir les bouteilles</button><button class="btn btn-clair" id="png">⬇️ QR en PNG</button><button class="btn btn-clair" id="svg">⬇️ QR en SVG</button></div></div>
  <div class="carte"><h2>Mouvements de stock</h2><div class="table-wrap"><table><tr><th>Date</th><th>Type</th><th class="num">Quantité</th><th>Commentaire</th><th>Enregistré le</th></tr>
    ${mvts.map(m => `<tr><td>${dateFr(m.date_mouvement)}</td><td>${esc(TYPES_MVT[m.type])}</td><td class="num"><b>${m.type === 'production' || (m.type === 'correction' && m.quantite > 0) ? '+' : m.type === 'correction' ? '' : '−'}${nb(m.quantite)}</b></td><td>${esc(m.commentaire || '')}</td><td style="white-space:nowrap">${dateHeure(m.cree_le)}</td></tr>`).join('')}
  </table></div></div>`;
  if ($('#b-mvt')) $('#b-mvt').onclick = () => formMouvement(lot, stock);
  $('#b-etq').onclick = () => formEtiquettes(lot);
  const url = lienQR(lot), nomF = 'QR-' + lot.numero;
  $('#b-etq2').onclick = () => formEtiquettes(lot);
  $('#b-pdf').onclick = async e => { const b = e.currentTarget; b.disabled = true; b.textContent = 'Préparation du PDF…';
    try { const n = Math.ceil(lot.quantite_produite); await telechargerEtiquettesPDF(lot, 1, n, n); toast('Étiquettes téléchargées.'); } catch (x) { toast(messageErreur(x), true); }
    b.disabled = false; b.textContent = '⬇️ Télécharger les étiquettes (PDF)'; };
  $('#png').onclick = async () => telecharger(nomF + '.png', await qrPng(url, 2000));
  $('#svg').onclick = () => telecharger(nomF + '.svg', qrSvg(url), 'image/svg+xml');
  if ($('#b-modif')) $('#b-modif').onclick = () => formModifLot(lot);
  $$('[data-s]').forEach(b => b.onclick = () => formStatut(lot, b.dataset.s));
}

function formModifLot(lot) {
  ouvrirModale(`<h2>Modifier le lot ${esc(lot.numero)}</h2>
  <p class="aide" style="margin-top:-8px">Le numéro, le QR code et la quantité produite ne sont pas modifiables (utilisez une correction de stock). Chaque modification est inscrite dans l'historique.</p>
  <form id="fm"><div class="grille">
    <div class="champ"><label>Date de fabrication</label><input name="date_fabrication" type="date" required value="${lot.date_fabrication}"></div>
    <div class="champ"><label>Date limite</label><input name="date_limite" type="date" required value="${lot.date_limite}"></div>
    <div class="champ"><label>Recette / version</label><input name="recette_version" value="${esc(lot.recette_version)}"></div>
    <div class="champ"><label>Unité</label><input name="unite" required value="${esc(lot.unite)}"></div>
    ${champsProduit(lot)}
    <div class="champ large"><label>Informations complémentaires (visibles par les clients)</label><textarea name="infos_publiques">${esc(lot.infos_publiques)}</textarea></div>
    <div class="champ large"><label>Observations internes</label><textarea name="observations">${esc(lot.observations)}</textarea></div>
  </div><div class="pied-modale"><button type="button" class="btn btn-clair" onclick="fermerModale()">Annuler</button><button class="btn btn-or" type="submit">Enregistrer</button></div></form>`);
  formulaire($('#fm'), async (d, form) => {
    const infos = await lireChampsProduit(d, form, lot);
    await q(sb.from('lots').update(Object.assign(infos, { date_fabrication: d.date_fabrication, date_limite: d.date_limite, recette_version: d.recette_version || null, unite: d.unite,
      infos_publiques: d.infos_publiques || null, observations: d.observations || null })).eq('id', lot.id));
    fermerModale(); toast('Lot modifié.'); router();
  });
}

function formStatut(lot, statut) {
  const titres = { bloque: '⚠️ Bloquer le lot', retire: '⛔ Retirer le lot du marché', actif: '✅ Réactiver le lot' };
  const defaut = { bloque: 'Ce lot fait l\'objet d\'une vérification. Merci de ne pas le consommer et de contacter JORIM.', retire: 'Ce lot a été retiré du marché. Ne le consommez pas et contactez JORIM pour un échange ou un remboursement.', actif: '' };
  ouvrirModale(`<h2>${titres[statut]} ${esc(lot.numero)}</h2>
  <form id="fs">${statut === 'actif' ? '<p>Le lot redeviendra « reconnu et valide » pour les clients.</p>' :
    `<div class="champ"><label>Message affiché aux clients *</label><textarea name="motif" required>${esc(defaut[statut])}</textarea><div class="aide">Ce message apparaît immédiatement sur la page publique pour ce lot.</div></div>`}
  ${statut === 'retire' ? '<label class="cases" style="display:block;margin-bottom:12px"><label><input type="checkbox" name="sortir" checked> Enregistrer aussi le stock disponible comme « retiré du marché »</label></label>' : ''}
  <div class="pied-modale"><button type="button" class="btn btn-clair" onclick="fermerModale()">Annuler</button><button class="btn ${statut === 'actif' ? 'btn-vert' : statut === 'bloque' ? 'btn-orange' : 'btn-rouge'}" type="submit">Confirmer</button></div></form>`);
  formulaire($('#fs'), async (d, form) => {
    if (statut === 'retire' && form.sortir.checked) {
      const s = await q(sb.from('stock_lots').select('disponible').eq('lot_id', lot.id).single());
      if (Number(s.disponible) > 0) await q(sb.from('mouvements_stock').insert({ lot_id: lot.id, type: 'retrait', quantite: Number(s.disponible), commentaire: 'Retrait du marché du lot' }));
    }
    await q(sb.from('lots').update({ statut, motif_statut: statut === 'actif' ? null : d.motif.trim() }).eq('id', lot.id));
    fermerModale(); toast('Statut du lot mis à jour.'); router();
  });
}

function formMouvement(lot, stock, apres) {
  const types = peut.mouvements();
  ouvrirModale(`<h2>Mouvement de stock — ${esc(lot.numero)}</h2>
  <p class="aide" style="margin-top:-8px">Disponible : <b>${nb(stock.disponible)} ${esc(lot.unite || stock.unite)}</b>. Un mouvement enregistré ne peut plus être modifié ni supprimé ; une erreur se corrige par une correction d'inventaire (administrateur).</p>
  <form id="fmv"><div class="grille">
    <div class="champ"><label>Type *</label><select name="type">${types.map(t => `<option value="${t}">${TYPES_MVT[t]}</option>`).join('')}</select></div>
    <div class="champ"><label>Quantité *</label><input name="quantite" type="number" step="any" required><div class="aide" id="aide-q"></div></div>
    <div class="champ"><label>Date</label><input name="date_mouvement" type="date" value="${aujourdhui()}" max="${aujourdhui()}" required></div>
    <div class="champ"><label>Commentaire</label><input name="commentaire" placeholder="Client, motif…"></div>
  </div><div class="pied-modale"><button type="button" class="btn btn-clair" onclick="fermerModale()">Annuler</button><button class="btn btn-or" type="submit">Enregistrer</button></div></form>`);
  const f = $('#fmv');
  const maj = () => { $('#aide-q').textContent = f.type.value === 'correction' ? 'Positive pour ajouter, négative pour retirer.' : ''; f.quantite.min = f.type.value === 'correction' ? '' : '0.01'; };
  f.type.onchange = maj; maj();
  formulaire(f, async d => {
    if (d.type === 'correction' && !d.commentaire) throw new Error('Indiquez le motif de la correction.');
    await q(sb.from('mouvements_stock').insert({ lot_id: lot.id || lot.lot_id, type: d.type, quantite: Number(d.quantite), date_mouvement: d.date_mouvement, commentaire: d.commentaire || null }));
    fermerModale(); toast('Mouvement enregistré.'); apres ? apres() : router();
  });
}

function formEtiquettes(lot) {
  const n = Math.min(Math.ceil(lot.quantite_produite), 500);
  ouvrirModale(`<h2>Étiquettes du lot ${esc(lot.numero)}</h2>
  <p class="aide" style="margin-top:-8px">Une étiquette par bouteille, numérotée de 001 à ${String(n).padStart(3, '0')}. Toutes portent <b>le QR code unique du lot</b>. Format 190 × 75 mm, 3 par page A4.</p>
  <form id="fe"><div class="grille"><div class="champ"><label>De la bouteille n°</label><input name="de" type="number" min="1" max="${n}" value="1" required></div>
  <div class="champ"><label>À la bouteille n°</label><input name="a" type="number" min="1" max="${n}" value="${n}" required></div></div>
  <div class="pied-modale"><button type="button" class="btn btn-clair" id="fe-imp">🖨️ Imprimer</button><button class="btn btn-or" type="submit">⬇️ Télécharger le PDF</button></div></form>`);
  const bornes = () => { const f = $('#fe'), de = Number(f.de.value), a = Number(f.a.value); if (!(de >= 1 && a <= n && a >= de)) throw new Error('Numéros de bouteilles invalides (1 à ' + n + ').'); return [de, a]; };
  $('#fe-imp').onclick = () => { try { const [de, a] = bornes(); fermerModale(); imprimerEtiquettes(lot, de, a, n); } catch (e) { toast(e.message, true); } };
  formulaire($('#fe'), async () => {
    const [de, a] = bornes();
    await telechargerEtiquettesPDF(lot, de, a, n);
    fermerModale(); toast('Étiquettes téléchargées.');
  });
}

/* ---------- PDF des étiquettes du lot (190 × 75 mm, 3 par page A4) ----------
   Le fond (modèle JORIM + lot + dates + QR du lot) est dessiné une seule fois ;
   seul le numéro de bouteille change d'une étiquette à l'autre. */
function chargerImage(src) {
  return new Promise((ok, ko) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => ko(new Error('Image de l\'étiquette introuvable')); i.src = src; });
}
async function fondEtiquette(lot) {
  const img = await chargerImage(URL_ADMIN + 'img/etiquette-fond.jpg');
  const k = 2, W = 1600, H = 631, cv = document.createElement('canvas'); cv.width = W * k; cv.height = H * k;
  const g = cv.getContext('2d'); g.scale(k, k); g.drawImage(img, 0, 0, W, H);
  // Zone « Traçabilité par lot »
  const x = 1247, y = 86, w = 326, h = 198;
  g.fillStyle = '#fdf6e3'; g.beginPath(); g.roundRect(x, y, w, h, 18); g.fill();
  g.fillStyle = '#0b1f5c'; g.textBaseline = 'alphabetic';
  g.font = 'bold 22px Arial, Helvetica, sans-serif'; g.fillText('Lot N° : ' + lot.numero, x + 14, y + 34, w - 24);
  const mois = Math.round((new Date(lot.date_limite) - new Date(lot.date_fabrication)) / (30.44 * 864e5));
  g.font = '26px sans-serif'; g.fillText('📅', x + 12, y + 118); g.fillText('🕒', x + 12, y + 174);
  g.font = '17px Arial, Helvetica, sans-serif'; g.fillText('Date de fabrication :', x + 50, y + 104);
  g.font = 'bold 17px Arial, Helvetica, sans-serif'; g.fillText(dateFr(lot.date_fabrication), x + 50, y + 124);
  g.font = '17px Arial, Helvetica, sans-serif';
  g.fillText(lot.type_date === 'DLC' ? 'À consommer jusqu\'au :' : 'À consommer de préférence', x + 50, y + 158);
  g.fillText((lot.type_date === 'DLC' ? '' : 'avant le : ') + dateFr(lot.date_limite) + (mois > 0 ? ` (${mois} mois)` : ''), x + 50, y + 178);
  // QR code du lot
  const qx = 1328, qy = 290, qw = 174, qh = 157;
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(qx, qy, qw, qh, 10); g.fill();
  const qr = qrModele(lienQR(lot)), n = qr.getModuleCount(), taille = qh - 10, m = taille / n, ox = qx + (qw - taille) / 2, oy = qy + 5;
  g.fillStyle = '#0b1f5c';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(ox + c * m, oy + r * m, m + 0.3, m + 0.3);
  return cv.toDataURL('image/jpeg', 0.92);
}
async function telechargerEtiquettesPDF(lot, de, a, total) {
  const fond = await fondEtiquette(lot);
  const pdf = new jspdf.jsPDF({ unit: 'mm', format: 'a4' });
  const L = 190, H = L * 631 / 1600, s = L / 1600, x0 = 10, ecart = 6, parPage = 3;
  const tot = String(total).padStart(3, '0');
  for (let i = de, k = 0; i <= a; i++, k++) {
    if (k && k % parPage === 0) pdf.addPage();
    const y0 = 10 + (k % parPage) * (H + ecart);
    pdf.addImage(fond, 'JPEG', x0, y0, L, H, 'fond', 'FAST');
    const bx = x0 + (1247 + 14) * s, by = y0 + (86 + 66) * s;
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(22 * s * 72 / 25.4);
    pdf.setTextColor(11, 31, 92); pdf.text('Bouteille N° : ', bx, by);
    pdf.setTextColor(200, 16, 46); pdf.text(String(i).padStart(3, '0') + '/' + tot, bx + pdf.getTextWidth('Bouteille N° : '), by);
    pdf.setDrawColor(200, 200, 200); pdf.setLineWidth(0.1); pdf.rect(x0, y0, L, H);   // repère de découpe
  }
  pdf.save(`Etiquettes-${lot.numero}.pdf`);
}

/* Étiquette JORIM (modèle fourni) : seules la zone « Traçabilité par lot » et le QR sont remplis automatiquement */
const ETQ_CSS = `.etq{position:relative;width:190mm;max-width:100%;aspect-ratio:1600/631;break-inside:avoid;container-type:inline-size;overflow:hidden;border-radius:1mm;font-family:"Arial Narrow",Arial,Helvetica,sans-serif}
  .etq .fond{position:absolute;inset:0;width:100%;height:100%;display:block}
  .etq .trace{position:absolute;left:77.9%;top:13.6%;width:20.4%;height:31.4%;background:#fdf6e3;border-radius:1.2cqw;padding:.9cqw 1cqw;color:#0b1f5c;display:flex;flex-direction:column;justify-content:space-between}
  .etq .l1{font-weight:700;font-size:1.42cqw;line-height:1.15;white-space:nowrap}.etq .rouge{color:#c8102e}
  .etq .ligne{display:flex;gap:.6cqw;align-items:center;font-size:1.05cqw;line-height:1.15}.etq .ligne b{font-weight:700}.etq .ico{font-size:1.7cqw}
  .etq .qr{position:absolute;left:83%;top:46%;width:10.9%;height:24.9%;background:#fff;display:flex;align-items:center;justify-content:center;border-radius:.6cqw}
  .etq .qr svg{height:94%;width:auto;display:block}`;
document.head.insertAdjacentHTML('beforeend', `<style>${ETQ_CSS} .etq-apercu .etq{width:100%;max-width:900px;border-radius:10px;box-shadow:0 4px 16px rgba(11,31,92,.15)}</style>`);
function etiquetteHTML(lot, i, total) {
  const mois = Math.round((new Date(lot.date_limite) - new Date(lot.date_fabrication)) / (30.44 * 864e5));
  const libDate = lot.type_date === 'DLC' ? 'À consommer jusqu\'au' : 'À consommer de préférence avant le';
  return `<div class="etq"><img class="fond" src="${URL_ADMIN}img/etiquette-fond.jpg" alt="">
      <div class="trace"><div class="l1">Lot N° : ${esc(lot.numero)}</div><div class="l1">Bouteille N° : <span class="rouge">${String(i).padStart(3, '0')}/${String(total).padStart(3, '0')}</span></div>
        <div class="ligne"><span class="ico">📅</span><div>Date de fabrication :<br><b>${dateFr(lot.date_fabrication)}</b></div></div>
        <div class="ligne"><span class="ico">🕒</span><div>${libDate} : <b>${dateFr(lot.date_limite)}</b>${mois > 0 ? ` (${mois} mois)` : ''}</div></div></div>
      <div class="qr">${qrSvg(lienQR(lot))}</div></div>`;
}
function imprimerEtiquettes(lot, de, a, total) {
  let html = '';
  for (let i = de; i <= a; i++) html += etiquetteHTML(lot, i, total);
  const w = window.open('', '_blank');
  if (!w) return toast('Autorisez les fenêtres pop-up pour imprimer.', true);
  w.document.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Étiquettes ${esc(lot.numero)}</title>
  <style>@page{size:A4;margin:8mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body{margin:0;font-family:"Arial Narrow",Arial,Helvetica,sans-serif;background:#e9ecf4}
  .barre{position:sticky;top:0;z-index:2;background:#0b1f5c;color:#fff;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;font-size:14px}
  .barre button{background:#e5b416;color:#0b1f5c;border:0;border-radius:8px;padding:9px 16px;font-weight:800;cursor:pointer}
  .planche{width:210mm;margin:12px auto;padding:8mm 10mm;background:#fff;display:grid;gap:5mm}
  ${ETQ_CSS}
  @media print{body{background:#fff}.barre{display:none}.planche{margin:0;padding:0;width:auto}}</style></head><body>
  <div class="barre"><span><b>Lot ${esc(lot.numero)}</b> — bouteilles ${String(de).padStart(3, '0')} à ${String(a).padStart(3, '0')} · cochez « Graphiques d'arrière-plan » à l'impression</span><button onclick="print()">🖨️ Imprimer</button></div>
  <div class="planche">${html}</div></body></html>`);
  w.document.close();
}

/* =====================================================================
   Stocks
   ===================================================================== */
async function vueStocks() {
  const [stocks, mvts] = await Promise.all([
    q(sb.from('stock_lots').select('*').order('lot_id', { ascending: false })),
    q(sb.from('mouvements_stock').select('*, lots(numero, unite)').order('id', { ascending: false }).limit(100)),
  ]);
  const parProduit = {};
  stocks.forEach(s => { const p = parProduit[s.produit] ||= { produit: s.produit, lots: 0, produit_qte: 0, vendu: 0, offert: 0, perdu: 0, retire: 0, disponible: 0 }; p.lots++; ['produit_qte', 'vendu', 'offert', 'perdu', 'retire', 'disponible'].forEach(k => p[k] += Number(s[k])); });
  $('#actions-titre').innerHTML = '<button class="btn btn-clair" id="exp">⬇️ Exporter (CSV)</button>';
  const cols = '<th class="num">Produit</th><th class="num">Vendu</th><th class="num">Offert</th><th class="num">Perdu</th><th class="num">Retiré</th><th class="num">Disponible</th>';
  const vals = s => `<td class="num">${nb(s.produit_qte)}</td><td class="num">${nb(s.vendu)}</td><td class="num">${nb(s.offert)}</td><td class="num">${nb(s.perdu)}</td><td class="num">${nb(s.retire)}</td><td class="num"><b>${nb(s.disponible)}</b></td>`;
  $('#vue').innerHTML = `
  <div class="carte"><h2>Par produit</h2><div class="table-wrap"><table><tr><th>Produit</th><th class="num">Lots</th>${cols}</tr>
    ${Object.values(parProduit).map(p => `<tr><td><b>${esc(p.produit)}</b></td><td class="num">${p.lots}</td>${vals(p)}</tr>`).join('') || '<tr><td colspan="8" class="vide">Aucun stock.</td></tr>'}</table></div></div>
  <div class="carte"><h2>Par lot</h2><div class="table-wrap"><table><tr><th>Lot</th><th>Produit</th><th>Statut</th>${cols}${peut.mouvements().length ? '<th></th>' : ''}</tr>
    ${stocks.map(s => `<tr><td class="code"><a href="#/lots/${s.lot_id}">${esc(s.numero)}</a></td><td>${esc(s.produit)}</td><td>${pastilleStatut(s.statut)}</td>${vals(s)}${peut.mouvements().length ? `<td>${s.statut !== 'retire' ? `<button class="btn btn-clair" data-mvt="${s.lot_id}" style="padding:7px 10px">+ Mouvement</button>` : ''}</td>` : ''}</tr>`).join('') || '<tr><td colspan="10" class="vide">Aucun lot.</td></tr>'}</table></div></div>
  <div class="carte"><h2>Journal des mouvements (100 derniers)</h2><div class="table-wrap"><table><tr><th>Date</th><th>Lot</th><th>Type</th><th class="num">Quantité</th><th>Commentaire</th></tr>
    ${mvts.map(m => `<tr><td>${dateFr(m.date_mouvement)}</td><td class="code">${esc(m.lots && m.lots.numero)}</td><td>${esc(TYPES_MVT[m.type])}</td><td class="num">${nb(m.quantite)}</td><td>${esc(m.commentaire || '')}</td></tr>`).join('')}</table></div></div>`;
  $$('[data-mvt]').forEach(b => b.onclick = () => { const s = stocks.find(x => x.lot_id == b.dataset.mvt); formMouvement({ id: s.lot_id, numero: s.numero, unite: s.unite }, s); });
  $('#exp').onclick = () => exportCSV(`stocks-jorim-${aujourdhui()}.csv`, stocks, [['numero', 'Lot'], ['produit', 'Produit'], ['statut', 'Statut'], ['date_fabrication', 'Fabrication'], ['date_limite', 'Date limite'], ['unite', 'Unité'], ['produit_qte', 'Produit'], ['vendu', 'Vendu'], ['offert', 'Offert'], ['perdu', 'Perdu'], ['retire', 'Retiré'], ['corrige', 'Corrections'], ['disponible', 'Disponible']]);
}

/* =====================================================================
   QR permanent (unique pour tous les emballages)
   ===================================================================== */
function qrModele(texte) { const qr = qrcode(0, 'H'); qr.addData(texte); qr.make(); return qr; }
function qrSvg(texte) {
  const qr = qrModele(texte), n = qr.getModuleCount(), m = 4, t = n + m * 2; let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" shape-rendering="crispEdges"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d}" fill="#0b1f5c"/></svg>`;
}
function qrPng(texte, taille) {
  const qr = qrModele(texte), n = qr.getModuleCount(), m = 4, t = n + m * 2, k = Math.floor(taille / t);
  const cv = document.createElement('canvas'); cv.width = cv.height = k * t;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#0b1f5c';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect((c + m) * k, (r + m) * k, k, k);
  return new Promise(res => cv.toBlob(res, 'image/png'));
}
/* =====================================================================
   Historique
   ===================================================================== */
async function vueHistorique() {
  const hist = await q(sb.from('historique').select('*').order('id', { ascending: false }).limit(500));
  $('#actions-titre').innerHTML = '<button class="btn btn-clair" id="exp">⬇️ Exporter (CSV)</button>';
  $('#vue').innerHTML = `<div class="carte"><div class="filtres"><input id="h-txt" placeholder="🔎 Lot, produit, utilisateur…">
    <select id="h-type"><option value="">Toutes les opérations</option><option value="lots">Lots</option><option value="mouvements_stock">Mouvements de stock</option><option value="parametres">Informations publiques / paramètres</option><option value="profils">Utilisateurs</option></select></div>
    <div id="h-table"></div><p class="aide">500 dernières opérations. Cliquez sur une ligne pour voir le détail. L'historique ne peut être ni modifié ni effacé.</p></div>`;
  let filtres = hist;
  const dessiner = () => {
    const t = $('#h-txt').value.toLowerCase(), ty = $('#h-type').value;
    filtres = hist.filter(h => (!ty || h.table_nom === ty) && (!t || [h.objet, h.auteur_email, h.action].join(' ').toLowerCase().includes(t)));
    $('#h-table').innerHTML = tableHistorique(filtres);
    $$('#h-table tr[data-h]').forEach(tr => tr.onclick = () => detailHistorique(filtres[tr.dataset.h]));
  };
  $('#h-txt').oninput = dessiner; $('#h-type').oninput = dessiner; dessiner();
  $('#exp').onclick = () => exportCSV(`historique-jorim-${aujourdhui()}.csv`, filtres, [[h => dateHeure(h.quand), 'Date'], ['auteur_email', 'Utilisateur'], ['action', 'Action'], ['table_nom', 'Type'], ['objet', 'Concerne'], [h => JSON.stringify(h.avant || ''), 'Avant'], [h => JSON.stringify(h.apres || ''), 'Après']]);
}
function detailHistorique(h) {
  const a = h.avant || {}, b = h.apres || {}, ignore = ['modifie_le', 'cree_le', 'id', 'cree_par', 'auteur'];
  const cles = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !ignore.includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  const v = x => x == null || x === '' ? '<span style="color:#aaa">—</span>' : esc(Array.isArray(x) ? x.join(', ') : x);
  ouvrirModale(`<h2>${esc(h.action)} — ${esc(h.objet || '')}</h2><p class="aide" style="margin-top:-8px">${dateHeure(h.quand)} · ${esc(h.auteur_email || 'système')}</p>
    <div class="table-wrap"><table><tr><th>Champ</th>${h.avant ? '<th>Avant</th>' : ''}<th>${h.avant ? 'Après' : 'Valeur'}</th></tr>
    ${cles.map(k => `<tr><td><b>${esc(k)}</b></td>${h.avant ? `<td>${v(a[k])}</td>` : ''}<td>${v(b[k])}</td></tr>`).join('') || '<tr><td colspan="3" class="vide">Aucun changement visible.</td></tr>'}</table></div>`);
}

/* =====================================================================
   Rapports
   ===================================================================== */
async function vueRapports() {
  const debut = aujourdhui().slice(0, 8) + '01';
  $('#vue').innerHTML = `<div class="carte"><div class="filtres" style="align-items:flex-end">
    <div><label>Du</label><input type="date" id="r-du" value="${debut}"></div><div><label>Au</label><input type="date" id="r-au" value="${aujourdhui()}"></div>
    <button class="btn btn-or" id="r-ok">Afficher</button></div><div id="r-res"></div></div>`;
  const calculer = async () => {
    const du = $('#r-du').value, au = $('#r-au').value;
    $('#r-res').innerHTML = '<div class="charge"><i></i></div>';
    const [mvts, lots] = await Promise.all([
      q(sb.from('mouvements_stock').select('*, lots(numero, unite, nom_produit)').gte('date_mouvement', du).lte('date_mouvement', au).order('date_mouvement')),
      q(sb.from('lots').select('numero, code_qr, nom_produit, date_fabrication, date_limite, quantite_produite, unite, statut, recette_version').gte('date_fabrication', du).lte('date_fabrication', au).order('date_fabrication')),
    ]);
    const r = {};
    mvts.forEach(m => { const nom = m.lots.nom_produit; const x = r[nom] ||= { production: 0, vente: 0, offert: 0, perte: 0, retrait: 0, correction: 0 }; x[m.type] += Number(m.quantite); });
    $('#r-res').innerHTML = `<h2 style="margin-top:8px">Du ${dateFr(du)} au ${dateFr(au)}</h2>
      <p style="color:var(--doux)">${lots.length} lot(s) fabriqué(s) · ${mvts.length} mouvement(s)</p>
      <div class="table-wrap"><table><tr><th>Produit</th><th class="num">Produit</th><th class="num">Vendu</th><th class="num">Offert</th><th class="num">Perdu</th><th class="num">Retiré</th><th class="num">Corrections</th></tr>
      ${Object.entries(r).map(([n, x]) => `<tr><td><b>${esc(n)}</b></td><td class="num">${nb(x.production)}</td><td class="num">${nb(x.vente)}</td><td class="num">${nb(x.offert)}</td><td class="num">${nb(x.perte)}</td><td class="num">${nb(x.retrait)}</td><td class="num">${nb(x.correction)}</td></tr>`).join('') || '<tr><td colspan="7" class="vide">Aucun mouvement sur la période.</td></tr>'}</table></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"><button class="btn btn-clair" id="x-lots">⬇️ Lots fabriqués (CSV)</button><button class="btn btn-clair" id="x-mvts">⬇️ Mouvements (CSV)</button></div>`;
    $('#x-lots').onclick = () => exportCSV(`lots-${du}-${au}.csv`, lots, [['numero', 'Lot'], ['nom_produit', 'Produit'], ['date_fabrication', 'Fabrication'], ['date_limite', 'Date limite'], ['quantite_produite', 'Quantité produite'], ['unite', 'Unité'], ['recette_version', 'Recette'], ['statut', 'Statut'], [l => lienQR(l), 'Lien du QR']]);
    $('#x-mvts').onclick = () => exportCSV(`mouvements-${du}-${au}.csv`, mvts, [['date_mouvement', 'Date'], [m => m.lots.numero, 'Lot'], [m => m.lots.nom_produit, 'Produit'], [m => TYPES_MVT[m.type], 'Type'], ['quantite', 'Quantité'], [m => m.lots.unite, 'Unité'], ['commentaire', 'Commentaire']]);
  };
  $('#r-ok').onclick = calculer; calculer();
}

/* =====================================================================
   Utilisateurs (administrateur)
   ===================================================================== */
async function vueUtilisateurs() {
  const profils = await q(sb.from('profils').select('*').order('cree_le'));
  $('#vue').innerHTML = `<div class="carte" style="background:#fffaf0"><b>Ajouter une personne :</b> envoyez-lui l'adresse <span class="code">${URL_ADMIN}</span>. Elle clique sur « Demander un accès » et crée son compte. Son compte apparaît ensuite ici : choisissez son rôle et activez-le.</div>
  <div class="carte"><div class="table-wrap"><table><tr><th>Nom</th><th>E-mail</th><th>Rôle</th><th>Accès</th><th>Créé le</th><th></th></tr>
  ${profils.map(p => `<tr><td><b>${esc(p.nom)}</b></td><td>${esc(p.email)}</td>
    <td><select data-role="${p.id}" ${p.id === moi.id ? 'disabled' : ''}>${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${p.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
    <td>${p.id === moi.id ? '<span class="pastille p-actif">Vous</span>' : `<button class="btn ${p.actif ? 'btn-clair' : 'btn-vert'}" data-actif="${p.id}" style="padding:7px 10px">${p.actif ? 'Désactiver' : 'Activer'}</button>`} ${p.actif ? '' : '<span class="pastille p-inactif">En attente</span>'}</td>
    <td>${dateFr(p.cree_le)}</td>
    <td>${p.id === moi.id ? '' : `<button class="btn" data-suppr="${p.id}" style="padding:7px 10px;background:#b42318;color:#fff">🗑️ Supprimer</button>`}</td></tr>`).join('')}</table></div></div>`;
  $$('[data-role]').forEach(s => s.onchange = async () => { try { await q(sb.from('profils').update({ role: s.value }).eq('id', s.dataset.role)); toast('Rôle mis à jour.'); } catch (e) { toast(messageErreur(e), true); router(); } });
  $$('[data-actif]').forEach(b => b.onclick = async () => { const p = profils.find(x => x.id === b.dataset.actif); try { await q(sb.from('profils').update({ actif: !p.actif }).eq('id', p.id)); toast(p.actif ? 'Accès désactivé.' : 'Accès activé.'); router(); } catch (e) { toast(messageErreur(e), true); } });
  $$('[data-suppr]').forEach(b => b.onclick = async () => {
    const p = profils.find(x => x.id === b.dataset.suppr);
    if (!confirm(`Supprimer définitivement le compte de ${p.nom || p.email} (${p.email}) ?\n\nCette personne ne pourra plus se connecter. Les lots et l'historique qu'elle a créés sont conservés. Cette action est irréversible.`)) return;
    try { const { error } = await sb.rpc('supprimer_utilisateur', { p_id: p.id }); if (error) throw error; toast('Utilisateur supprimé définitivement.'); router(); }
    catch (e) { toast(messageErreur(e), true); }
  });
}

/* =====================================================================
   Paramètres (administrateur)
   ===================================================================== */
async function vueParametres() {
  const lignes = await q(sb.from('parametres').select('*').order('cle'));
  $('#vue').innerHTML = `<form class="carte" id="fpar"><p class="aide" style="margin-top:0">Le slogan, la présentation, le WhatsApp et l'e-mail sont affichés sur la page publique. Chaque modification est inscrite dans l'historique.</p>
    ${lignes.map(l => `<div class="champ"><label>${esc(l.libelle || l.cle)}</label>${l.cle === 'presentation' ? `<textarea name="${esc(l.cle)}">${esc(l.valeur)}</textarea>` : `<input name="${esc(l.cle)}" value="${esc(l.valeur)}" ${l.cle === 'alerte_jours' ? 'type="number" min="1"' : ''} ${l.cle === 'prefixe_lot' ? 'pattern="[A-Z0-9]{2,6}" title="2 à 6 lettres majuscules ou chiffres"' : ''}>`}${l.cle === 'prefixe_lot' ? '<div class="aide">Format des numéros : PRÉFIXE-AAAAMMJJ-001 (ex. JOR-20261228-001). Ne s\'applique qu\'aux nouveaux lots.</div>' : ''}</div>`).join('')}
    <button class="btn btn-or" type="submit">Enregistrer</button></form>`;
  formulaire($('#fpar'), async d => {
    for (const l of lignes) if (d[l.cle] !== undefined && d[l.cle] !== l.valeur) await q(sb.from('parametres').update({ valeur: d[l.cle].trim() }).eq('cle', l.cle));
    Object.assign(parametres, d); toast('Paramètres enregistrés.'); router();
  });
}

/* ---------- Démarrage ---------- */
window.fermerModale = fermerModale;
sb.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY') ecranAuth('mdp'); });
demarrer();
