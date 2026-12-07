// SPEC_6 : export d'un planning .pla vers iCalendar (RFC 5545).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PlaParser = require('../pla/PlaParser.js');
const VEvent = require('./VEvent.js');

const JOUR_MS = 24 * 3600 * 1000;

const formateurs = {};

// Lève une RangeError si le fuseau est inconnu.
function partiesLocales(tz, ts) {
    formateurs[tz] = formateurs[tz] || new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    const p = {};
    formateurs[tz].formatToParts(new Date(ts)).forEach((x) => { p[x.type] = Number(x.value); });
    return p;
}

function localVersUtc(tz, a, mo, j, h, mi) {
    const local = Date.UTC(a, mo, j, h, mi);
    const decalage = (ts) => {
        const p = partiesLocales(tz, ts);
        return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ts;
    };
    let utc = local - decalage(local);
    utc = local - decalage(utc); // Seconde passe pour les dates proches d'un changement d'heure
    return new Date(utc);
}

function parisVersUtc(a, mo, j, h, mi) {
    return localVersUtc('Europe/Paris', a, mo, j, h, mi);
}

function lundiIso(annee, semaine) {
    const jan4 = Date.UTC(annee, 0, 4);
    const decalage = (new Date(jan4).getUTCDay() + 6) % 7;
    return new Date(jan4 + ((semaine - 1) * 7 - decalage) * JOUR_MS);
}

// 52 ou 53 : la semaine du 28 décembre est toujours la dernière de l'année ISO.
function nbSemainesIso(annee) {
    return Math.floor((Date.UTC(annee, 11, 28) - lundiIso(annee, 1).getTime()) / (7 * JOUR_MS)) + 1;
}

function formatUtc(date) {
    return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function plier(ligne) {
    let out = '';
    let n = 0;
    for (const ch of ligne) {
        const b = Buffer.byteLength(ch);
        if (n + b > 75) { out += '\r\n '; n = 1; }
        out += ch;
        n += b;
    }
    return out;
}

function chargerModele(fichier) {
    const m = path.basename(fichier).match(/^S(\d+)(?:_(\d+))?_(Dom|Int)_.+\.pla$/);
    if (!m) throw new Error(`Nom de fichier non reconnu : ${fichier} (attendu S<n>[_<m>]_Dom|Int_<Nom>.pla)`);
    if (!fs.existsSync(fichier)) throw new Error(`Fichier introuvable : ${fichier}`);

    const parser = new PlaParser(m[3], false, false);
    parser.silent = true;
    parser.parse(fs.readFileSync(fichier, 'utf8'));
    if (parser.errorCount > 0) throw new Error(`Fichier ${fichier} mal formé (${parser.errorCount} erreur(s))`);

    const debut = Number(m[1]);
    return {
        fichier, type: m[3], header: parser.header, grid: parser.grid,
        debut, fin: m[2] ? Number(m[2]) : debut,
        nom: m[2] ? `S${m[1]}_${m[2]}` : `S${m[1]}`
    };
}

function nomEntite(modele) {
    const h = modele.header;
    return modele.type === 'Dom' ? `${h.civilite} ${h.nom}` : `${h.initiale} ${h.nom}`;
}

// L'année ISO d'un jour peut différer de son année civile (ex. 29/12/2025 = semaine 1 de 2026).
function semaineIso(jour) {
    const jeudi = new Date(jour.getTime() + (3 - (jour.getUTCDay() + 6) % 7) * JOUR_MS);
    const annee = jeudi.getUTCFullYear();
    return { annee, semaine: Math.floor((jeudi - lundiIso(annee, 1)) / (7 * JOUR_MS)) + 1 };
}

function joursDesSemaines(annee, semaineDebut, semaineFin) {
    const max = nbSemainesIso(annee);
    if (!(semaineDebut >= 1 && semaineFin <= max && semaineDebut <= semaineFin)) {
        throw new Error(`Période invalide : les semaines de ${annee} vont de 1 à ${max}`);
    }
    const debut = lundiIso(annee, semaineDebut).getTime();
    const nb = (semaineFin - semaineDebut + 1) * 7;
    return Array.from({ length: nb }, (_, i) => new Date(debut + i * JOUR_MS));
}

function lireDate(texte) {
    const m = String(texte).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m && new Date(Date.UTC(m[1], m[2] - 1, m[3]));
    if (!d || d.getUTCDate() !== Number(m[3]) || d.getUTCMonth() !== m[2] - 1) {
        throw new Error(`Date invalide : "${texte}" (format attendu AAAA-MM-JJ)`);
    }
    return d;
}

function joursEntre(du, au) {
    const debut = lireDate(du).getTime();
    const fin = lireDate(au).getTime();
    if (debut > fin) throw new Error('Période invalide : la date de début est après la date de fin');
    return Array.from({ length: (fin - debut) / JOUR_MS + 1 }, (_, i) => new Date(debut + i * JOUR_MS));
}

function exporterIcs(fichiers, jours, maintenant = new Date()) {
    const modeles = fichiers.map(chargerModele);
    const entite = nomEntite(modeles[0]);
    if (modeles.some((m) => m.type !== modeles[0].type || nomEntite(m) !== entite)) {
        throw new Error('Les fichiers fournis ne concernent pas tous le même domicile ou intervenant');
    }
    // Suffixe stable par personne : deux plannings différents n'auront jamais le même UID.
    const empreinte = crypto.createHash('md5').update(modeles[0].type + entite).digest('hex').slice(0, 8);

    const evenements = [];
    const nonCouvertes = [];
    let nbCreneaux = 0;

    for (const jour of jours) {
        const { annee, semaine } = semaineIso(jour);
        const modele = modeles.find((m) => semaine >= m.debut && semaine <= m.fin);
        if (!modele) {
            if (!nonCouvertes.includes(semaine)) nonCouvertes.push(semaine);
            continue;
        }
        const j = (jour.getUTCDay() + 6) % 7;
        const heure = (c) => formatUtc(parisVersUtc(jour.getUTCFullYear(), jour.getUTCMonth(), jour.getUTCDate(), Math.floor(c / 2), (c % 2) * 30));

        let k = 0;
        while (k < 48) {
            const cellule = modele.grid[k][j];
            if (!cellule) { k++; continue; }
            let fin = k + 1;
            while (fin < 48 && modele.grid[fin][j] && modele.grid[fin][j].texte === cellule.texte) fin++;

            const ev = new VEvent();
            ev.uid = `${annee}W${String(semaine).padStart(2, '0')}-${j + 1}-${k}-${empreinte}@adom-tiloint`;
            ev.dtstamp = formatUtc(maintenant);
            ev.dtstart = heure(k);
            ev.dtend = heure(fin); // fin = 48 -> 24h00, normalisé au lendemain 00h00 par Date.UTC
            ev.summary = cellule.texte;
            ev.location = modele.type === 'Dom' ? modele.header.adresse : cellule.adresse || null;
            ev.description = `Planning ${modele.type === 'Dom' ? 'domicile de' : 'intervenant'} ${entite} (modele ${modele.nom})`;
            evenements.push(ev);

            nbCreneaux += fin - k;
            k = fin;
        }
    }

    if (evenements.length === 0) return { ics: null, entite, nbEvenements: 0, nbCreneaux: 0, nonCouvertes };

    const lignes = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Adom//Planning//FR']
        .concat(evenements.map((ev) => ev.toIcs()).join('\r\n').split('\r\n'))
        .concat(['END:VCALENDAR']);
    const ics = lignes.map(plier).join('\r\n') + '\r\n';

    return { ics, entite, nbEvenements: evenements.length, nbCreneaux, nonCouvertes };
}

module.exports = {
    exporterIcs, joursDesSemaines, joursEntre, semaineIso, nbSemainesIso, lundiIso,
    parisVersUtc, localVersUtc, partiesLocales, plier, chargerModele, lireDate
};
