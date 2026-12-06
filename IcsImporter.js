// SPEC_7 : import du calendrier iCalendar (.ics) d'un intervenant libéral vers un planning .pla.
const fs = require('fs');
const path = require('path');
const IcsParser = require('./IcsParser.js');
const { chargerModele, localVersUtc, partiesLocales, lireDate, semaineIso } = require('./IcsExporter.js');

const JOUR_MS = 24 * 3600 * 1000;
const PARIS = 'Europe/Paris';
const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const JOURS_ICS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const MAX_OCCURRENCES = 10000;

// Un « numéro de jour » = nombre de jours depuis le 01/01/1970 : pratique pour avancer jour par jour.
const jourDe = (ts) => Math.floor(ts / JOUR_MS);
const jourSemaine = (n) => (new Date(n * JOUR_MS).getUTCDay() + 6) % 7;
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}h${String(min % 60).padStart(2, '0')}`;
const texteJour = (n) => {
    const d = new Date(n * JOUR_MS);
    return `${JOURS[jourSemaine(n)]} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

function entierPositif(v, nom) {
    if (!/^\d+$/.test(v) || Number(v) === 0) throw new Error(`${nom}=${v} invalide`);
    return Number(v);
}

// Date (AAAAMMJJ) ou date-heure (AAAAMMJJTHHMMSS[Z]) iCalendar ; sans Z, l'heure est dans le fuseau tz.
function lireValeurIcs(valeur, tz) {
    const m = String(valeur).trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
    const a = m && Number(m[1]), mo = m && Number(m[2]) - 1, j = m && Number(m[3]);
    const d = m && new Date(Date.UTC(a, mo, j));
    if (!m || d.getUTCMonth() !== mo || d.getUTCDate() !== j || (m[4] && (m[4] > 23 || m[5] > 59 || m[6] > 59))) {
        throw new Error(`Date "${valeur}" invalide`);
    }
    const jour = jourDe(d.getTime());
    if (!m[4]) return { dateSeule: true, jour };
    const h = Number(m[4]), mi = Number(m[5]), s = Number(m[6]);
    const utc = localVersUtc(m[7] ? 'UTC' : tz, a, mo, j, h, mi).getTime() + s * 1000;
    return { dateSeule: false, jour, h, mi, s, utc, enUtc: Boolean(m[7]) };
}

// TZID nettoyé et vérifié ; sans TZID, on prend le fuseau par défaut.
function fuseau(tzid, defaut) {
    if (!tzid) return defaut;
    const tz = tzid.replace(/^"|"$/g, '').replace(/^\//, '');
    try { partiesLocales(tz, 0); } catch (e) { throw new Error(`Fuseau horaire inconnu : ${tz}`); }
    return tz;
}

function lireDuree(texte) {
    const t = String(texte).trim();
    const m = t.match(/^([+-])?P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/);
    if (!m || /P$|T$/.test(t)) throw new Error(`Duree "${texte}" invalide`);
    const s = ((Number(m[2] || 0) * 7 + Number(m[3] || 0)) * 24 + Number(m[4] || 0)) * 3600 + Number(m[5] || 0) * 60 + Number(m[6] || 0);
    return (m[1] === '-' ? -s : s) * 1000;
}

// Sous-ensemble pris en charge (cahier : COUNT, UNTIL, BYDAY) ; le reste est rejeté plutôt qu'interprété approximativement.
function lireRrule(texte) {
    const r = { interval: 1 };
    for (const partie of texte.split(';')) {
        const [cle, val = ''] = partie.split('=');
        switch (cle) {
            case 'FREQ':
                if (!['DAILY', 'WEEKLY'].includes(val)) throw new Error(`RRULE FREQ=${val} non prise en charge`);
                r.freq = val;
                break;
            case 'INTERVAL': r.interval = entierPositif(val, 'INTERVAL'); break;
            case 'COUNT': r.count = entierPositif(val, 'COUNT'); break;
            case 'UNTIL': r.until = val; break;
            case 'BYDAY':
                r.byday = val.split(',').map((jd) => {
                    const i = JOURS_ICS.indexOf(jd);
                    if (i < 0) throw new Error(`RRULE BYDAY=${jd} non pris en charge`);
                    return i;
                }).sort((x, y) => x - y);
                break;
            case 'WKST':
                if (val !== 'MO') throw new Error(`RRULE WKST=${val} non pris en charge`);
                break;
            default:
                throw new Error(`RRULE ${cle} non prise en charge`);
        }
    }
    if (!r.freq) throw new Error('RRULE sans FREQ');
    if (r.count && r.until) throw new Error('RRULE avec COUNT et UNTIL a la fois');
    return r;
}

// Débuts (UTC) de toutes les occurrences, en répétant l'heure locale du fuseau de l'événement (RFC 5545).
function debutsOccurrences(ev, debut, tz, jourMax) {
    const versUtc = (jour) => {
        const d = new Date(jour * JOUR_MS);
        return localVersUtc(debut.enUtc ? 'UTC' : tz, d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), debut.h, debut.mi).getTime() + debut.s * 1000;
    };
    const debuts = [{ utc: debut.utc, jour: debut.jour }];

    if (ev.rrule) {
        const r = lireRrule(ev.rrule);
        const fin = r.until ? lireValeurIcs(r.until, tz) : null;
        const pas = (r.freq === 'DAILY' ? 1 : 7) * r.interval;
        const base0 = r.freq === 'DAILY' ? debut.jour : debut.jour - jourSemaine(debut.jour);
        let termine = false;
        for (let base = base0; !termine && base <= jourMax + 1; base += pas) {
            const candidats = r.freq === 'DAILY'
                ? (!r.byday || r.byday.includes(jourSemaine(base)) ? [base] : [])
                : (r.byday || [jourSemaine(debut.jour)]).map((i) => base + i);
            for (const jour of candidats) {
                if (jour <= debut.jour) continue; // DTSTART est toujours la 1re occurrence
                const utc = versUtc(jour);
                if ((fin && (fin.dateSeule ? jour > fin.jour : utc > fin.utc)) || (r.count && debuts.length >= r.count)
                    || jour > jourMax + 1 || debuts.length >= MAX_OCCURRENCES) {
                    termine = true;
                    break;
                }
                debuts.push({ utc, jour });
            }
        }
    }

    for (const { valeur, tzid } of ev.rdate) {
        if (valeur.includes('/')) throw new Error('RDATE de type PERIOD non pris en charge');
        const d = lireValeurIcs(valeur, fuseau(tzid, tz));
        debuts.push({ utc: d.dateSeule ? versUtc(d.jour) : d.utc, jour: d.jour });
    }
    const exclus = ev.exdate.map(({ valeur, tzid }) => lireValeurIcs(valeur, fuseau(tzid, tz)));
    return debuts
        .filter((o) => !exclus.some((x) => (x.dateSeule ? x.jour === o.jour : x.utc === o.utc)))
        .filter((o, i, tab) => tab.findIndex((p) => p.utc === o.utc) === i)
        .sort((x, y) => x.utc - y.utc);
}

// Créneaux de 30 min (heure de Paris) couverts par [debutUtc, finUtc[, arrondis vers l'extérieur.
function creneauxCouverts(debutUtc, finUtc) {
    const a = partiesLocales(PARIS, debutUtc);
    const b = partiesLocales(PARIS, finUtc);
    const jA = jourDe(Date.UTC(a.year, a.month - 1, a.day));
    const jB = jourDe(Date.UTC(b.year, b.month - 1, b.day));
    const mA = a.hour * 60 + a.minute;
    const mB = b.hour * 60 + b.minute + (b.second > 0 ? 1 : 0);
    const creneaux = [];
    for (let j = jA; j <= jB; j++) {
        const k1 = j === jB ? Math.ceil(mB / 30) : 48;
        for (let k = j === jA ? Math.floor(mA / 30) : 0; k < k1; k++) creneaux.push({ jour: j, k });
    }
    return { creneaux, jA, jB, mA, mB };
}

function analyserEvenement(ev, numero, jourDu, jourAu) {
    const res = { numero, summary: ev.summary || '(sans titre)', cellule: ev.toCelluleInt(), avertissements: [], rejet: null, occurrences: [] };
    try {
        if (ev.isAllDay) {
            res.libelle = `le ${texteJour(lireValeurIcs(ev.dtstart, PARIS).jour)} (journee entiere sans heure)`;
            res.rejet = 'Evenement sur journee entiere incompatible avec les creneaux de 30 minutes.';
            return res;
        }
        const tz = fuseau(ev.tzid, PARIS);
        const debut = lireValeurIcs(ev.dtstart, tz);
        let dureeMs;
        if (ev.dtend) {
            const fin = lireValeurIcs(ev.dtend, fuseau(ev.tzidFin, tz));
            if (fin.dateSeule) throw new Error('DTEND sans heure pour un evenement horaire');
            dureeMs = fin.utc - debut.utc;
        } else if (ev.duration) {
            dureeMs = lireDuree(ev.duration);
        } else {
            dureeMs = 30 * 60000;
            res.avertissements.push('Ni DTEND ni DURATION : duree par defaut de 30 min.');
        }
        if (dureeMs <= 0) throw new Error('La fin de l\'evenement doit etre apres son debut.');

        const premier = creneauxCouverts(debut.utc, debut.utc + dureeMs);
        res.libelle = premier.jA === premier.jB
            ? `le ${texteJour(premier.jA)} de ${hhmm(premier.mA)} a ${hhmm(premier.mB)}`
            : `du ${texteJour(premier.jA)} ${hhmm(premier.mA)} au ${texteJour(premier.jB)} ${hhmm(premier.mB)}`;
        if (ev.rrule || ev.rdate.length) res.libelle += ' (evenement recurrent)';

        const dureeMin = Math.ceil(dureeMs / 60000);
        const k0 = premier.creneaux[0].k;
        const k1 = premier.creneaux[premier.creneaux.length - 1].k + 1;
        if (premier.mA % 30 !== 0 || premier.mB % 30 !== 0) {
            const arrondi = premier.creneaux.length * 30;
            res.avertissements.push(premier.mA % 30 === 0
                ? `Duree de ${dureeMin} min arrondie au creneau superieur (${arrondi} min : ${hhmm(k0 * 30)}-${hhmm(k1 * 30)}).`
                : `Horaire non aligne sur les demi-heures : creneaux ${hhmm(k0 * 30)}-${hhmm(k1 * 30)} reserves (${arrondi} min).`);
        }

        for (const o of debutsOccurrences(ev, debut, tz, jourAu)) {
            const { creneaux } = creneauxCouverts(o.utc, o.utc + dureeMs);
            const dansPeriode = creneaux.filter((c) => c.jour >= jourDu && c.jour <= jourAu);
            if (dansPeriode.length) res.occurrences.push({ debutUtc: o.utc, creneaux: dansPeriode });
        }
        if (!res.occurrences.length) res.rejet = 'Aucune occurrence dans la periode demandee.';
    } catch (e) {
        res.rejet = e.message;
    }
    return res;
}

function analyserIcs(texte, du, au) {
    const jourDu = jourDe(lireDate(du).getTime());
    const jourAu = jourDe(lireDate(au).getTime());
    if (jourDu > jourAu) throw new Error('Periode invalide : la date de debut est apres la date de fin');

    const parser = new IcsParser(false, false);
    const jetons = parser.tokenize(texte);
    if (!jetons.length || jetons[0].name !== 'BEGIN:VCALENDAR' || jetons[jetons.length - 1].name !== 'END:VCALENDAR') {
        throw new Error('Structure iCalendar invalide : BEGIN:VCALENDAR ou END:VCALENDAR manquant');
    }
    const nbDetectes = jetons.filter((t) => t.name === 'BEGIN:VEVENT').length;
    if (nbDetectes === 0) throw new Error('Aucun evenement VEVENT dans le fichier');
    parser.parse(texte);
    if (parser.version !== '2.0') throw new Error('Structure iCalendar invalide : VERSION:2.0 manquante');
    if (!parser.prodid) throw new Error('Structure iCalendar invalide : PRODID manquant');

    return {
        nbDetectes,
        nbInvalides: nbDetectes - parser.parsedVEvent.length,
        evenements: parser.parsedVEvent.map((ev, i) => analyserEvenement(ev, i + 1, jourDu, jourAu))
    };
}

// Charge tous les .pla d'un dossier (sous-dossiers compris) ; les fichiers invalides sont mis de côté.
function chargerPlannings(dossier) {
    const modeles = [];
    const ignores = [];
    const parcourir = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') parcourir(p);
            else if (e.isFile() && e.name.endsWith('.pla')) {
                try { modeles.push(chargerModele(p)); } catch (err) { ignores.push({ fichier: p, message: err.message }); }
            }
        }
    };
    parcourir(dossier);
    return { modeles, ignores };
}

/**
 * Place les occurrences importables dans une grille par semaine ISO.
 * Chaque grille part du modèle .pla existant de l'intervenant pour cette semaine : rien n'est écrasé,
 * un créneau déjà occupé (planning de l'intervenant ou d'un domicile) est signalé en conflit et non importé.
 */
function preparerImport(analyse, intervenant, modeles, metier) {
    const ident = intervenant.match(/^([A-Za-zÀ-ÿ]\.) (.+)$/);
    if (!ident) throw new Error(`Intervenant "${intervenant}" invalide (format attendu : "C. Gross")`);
    const plannings = modeles.filter((m) => m.type === 'Int' && `${m.header.initiale} ${m.header.nom}` === intervenant);
    const domiciles = modeles.filter((m) => m.type === 'Dom');
    const metierFinal = plannings.length ? plannings[0].header.metier : metier;
    if (!metierFinal) throw new Error(`Aucun planning existant pour ${intervenant} : precisez son metier avec --metier`);

    const semaines = new Map();
    const semaineDe = (jour) => {
        const { annee, semaine } = semaineIso(new Date(jour * JOUR_MS));
        const cle = `${annee}-${semaine}`;
        if (!semaines.has(cle)) {
            const base = plannings.find((m) => semaine >= m.debut && semaine <= m.fin);
            semaines.set(cle, {
                annee, semaine, modifiee: false,
                nomFichier: `S${semaine}_Int_${ident[2].replace(/\s+/g, '_')}.pla`,
                grid: base ? base.grid.map((ligne) => ligne.slice()) : Array.from({ length: 48 }, () => Array(7).fill(null)),
                sources: Array.from({ length: 48 }, (_, k) => Array(7).fill(base ? `${path.basename(base.fichier)}, ligne ${k + 3}` : null))
            });
        }
        return semaines.get(cle);
    };
    const occupation = (jour, k) => {
        const s = semaineDe(jour);
        const j = jourSemaine(jour);
        if (s.grid[k][j]) return { texte: s.grid[k][j].texte, source: s.sources[k][j] };
        for (const m of domiciles) {
            const c = s.semaine >= m.debut && s.semaine <= m.fin && m.grid[k][j];
            if (c && c.prestataire === intervenant) {
                return { texte: `${c.texte} chez ${m.header.civilite} ${m.header.nom}`, source: `${path.basename(m.fichier)}, ligne ${k + 3}` };
            }
        }
        return null;
    };

    const conflits = [];
    for (const evt of analyse.evenements) {
        evt.importees = 0;
        if (evt.rejet) continue;
        for (const occ of evt.occurrences) {
            const c = occ.creneaux.find((x) => occupation(x.jour, x.k));
            if (c) {
                conflits.push({ evenement: evt.numero, jour: texteJour(c.jour), heure: `${hhmm(c.k * 30)}-${hhmm(c.k * 30 + 30)}`, ...occupation(c.jour, c.k) });
                continue;
            }
            for (const x of occ.creneaux) {
                const s = semaineDe(x.jour);
                s.grid[x.k][jourSemaine(x.jour)] = { texte: evt.cellule };
                s.sources[x.k][jourSemaine(x.jour)] = `import (evenement ${evt.numero})`;
                s.modifiee = true;
            }
            evt.importees++;
        }
    }

    return {
        enTete: `### ${intervenant} -- ${metierFinal}`,
        semaines: [...semaines.values()].filter((s) => s.modifiee).sort((a, b) => a.annee - b.annee || a.semaine - b.semaine),
        conflits
    };
}

// Format PlanInfo : en-tête, ligne des jours, 48 lignes de 7 cellules suivies de « ; », CRLF, pas de saut final.
function grilleVersPla(enTete, grid) {
    const lignes = [enTete, JOURS.join(';')];
    for (const ligne of grid) lignes.push(ligne.map((c) => (c ? c.texte : 'vide') + ';').join(''));
    return lignes.join('\r\n');
}

// Tout ou rien : on refuse si un fichier existe déjà, et on supprime ce qui a été écrit en cas d'erreur.
function ecrireImport(preparation, dossierSortie) {
    const cibles = preparation.semaines.map((s) => ({
        chemin: path.join(dossierSortie, s.nomFichier),
        contenu: grilleVersPla(preparation.enTete, s.grid),
        semaine: s.semaine
    }));
    const existant = cibles.find((c) => fs.existsSync(c.chemin));
    if (existant) throw new Error(`Le fichier ${existant.chemin} existe deja : ecriture refusee, aucun fichier modifie`);

    const ecrits = [];
    try {
        fs.mkdirSync(dossierSortie, { recursive: true });
        for (const c of cibles) {
            fs.writeFileSync(c.chemin + '.tmp', c.contenu, 'utf8');
            ecrits.push(c.chemin + '.tmp');
        }
        for (const c of cibles) {
            fs.renameSync(c.chemin + '.tmp', c.chemin);
            ecrits.push(c.chemin);
        }
    } catch (e) {
        ecrits.forEach((f) => { if (fs.existsSync(f)) fs.unlinkSync(f); });
        throw new Error(`Erreur pendant l'ecriture, aucune modification conservee : ${e.message}`);
    }
    return cibles;
}

module.exports = { analyserIcs, chargerPlannings, preparerImport, ecrireImport, grilleVersPla, lireDuree, lireRrule };
