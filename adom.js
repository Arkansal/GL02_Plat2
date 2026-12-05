#!/usr/bin/env node
// Point d'entrée : node adom.js <commande> [arguments] [options] (cahier, section 5.1)

const fs = require('fs');
const readline = require('readline');
const colors = require('colors');
const conflits = require('./conflits.js');
const modifier = require('./modifier.js');

// Dossier des plannings utilisé quand la commande n'en reçoit pas.
const DOSSIER_PLANNINGS = './data_SujetA';

// Pose une question (o/n) dans le terminal. Toute autre réponse que "o",
// ou l'absence de réponse, vaut "non".
function confirmer(question) {
	return new Promise(resolve => {
		const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
		let reponse = '';
		rl.question(question, r => { reponse = r; rl.close(); });
		rl.on('close', () => resolve(reponse.trim().toLowerCase() === 'o'));
	});
}

// vega et vega-lite ne se chargent plus avec require() (modules ESM) :
// la SPEC_8 devra utiliser `await import('vega')`.

const cli = require('@caporal/core').default;

// "--semaine 20" donne [20, 20], "--semaines 21-52" donne [21, 52].
// Renvoie null si le numéro est invalide.
function lirePlageSemaines(options) {
	let m;
	if (options.semaines !== undefined) {
		m = String(options.semaines).trim().match(/^(\d{1,2})-(\d{1,2})$/);
	} else {
		m = String(options.semaine).trim().match(/^(\d{1,2})()$/);
	}
	if (!m) return null;
	const debut = Number(m[1]);
	const fin = m[2] ? Number(m[2]) : debut;
	if (debut < 1 || fin > conflits.SEMAINE_MAX || debut > fin) return null;
	return [debut, fin];
}

cli.name('adom')
	.version('0.07')

	// SPEC_4 - Détecter les conflits entre plannings (section 5.5)
	.command('conflits', 'Detecter les conflits entre plannings de domiciles et d\'intervenants (SPEC_4)')
	.argument('<dossier>', 'Dossier de plannings .pla')
	.option('--semaine <n>', 'Numero de semaine ISO a analyser')
	.option('--semaines <a-b>', 'Plage de semaines a analyser, par exemple 21-52')
	.action(({ args, options }) => {
		if (options.semaine === undefined && options.semaines === undefined) {
			console.error('Erreur : indiquez --semaine <n> ou --semaines <a-b>.'.red);
			process.exitCode = 1;
			return;
		}
		const plage = lirePlageSemaines(options);
		if (!plage) {
			console.error(`Erreur : numero de semaine invalide (attendu entre 1 et ${conflits.SEMAINE_MAX}, par exemple --semaine 20 ou --semaines 21-52).`.red);
			process.exitCode = 1;
			return;
		}

		let charge;
		try {
			charge = conflits.chargerDossier(args.dossier);
		} catch (e) {
			console.error(`Erreur : ${e.message}`.red);
			process.exitCode = 1;
			return;
		}

		let total = 0;
		for (let semaine = plage[0]; semaine <= plage[1]; semaine++) {
			const analyse = conflits.analyserSemaine(charge.plannings, semaine, charge.rejets);
			analyse.avertissements.forEach(a => console.log(`[AVERTISSEMENT] ${a}`.yellow));

			if (analyse.fichiers.length === 0) {
				console.log(`[AVERTISSEMENT] Aucun fichier valide ne couvre la semaine ${semaine}.`.yellow);
				continue;
			}
			if (analyse.fichiers.length < 2) {
				console.log(`[AVERTISSEMENT] Semaine ${semaine} : un seul planning valide (${analyse.fichiers[0]}), il en faut au moins deux pour comparer.`.yellow);
				continue;
			}
			if (analyse.conflits.length === 0) {
				console.log(`Analyse des conflits pour la semaine ${semaine} (${analyse.fichiers.join(', ')}) :`);
				console.log('Aucun conflit detecte entre les plannings charges.'.green);
				continue;
			}
			for (const c of analyse.conflits) {
				console.log(conflits.formaterConflit(c, semaine).red);
			}
			total += analyse.conflits.length;
		}

		if (total > 0) {
			console.log(`Bilan : ${total} conflit${total > 1 ? 's detectes' : ' detecte'}.`);
		}
	})

	// SPEC_5 - Ajouter ou supprimer une intervention sans conflit (section 5.6)
	.command('modifier', 'Ajouter ou supprimer une intervention dans un planning .pla, sans conflit (SPEC_5)')
	.argument('<cible>', 'Fichier .pla a modifier (chemin ou nom de fichier), ou nom de la personne')
	.option('--ajouter <texte>', 'Intervention a ajouter, par exemple "Infirmiere (C. Gross)"')
	.option('--supprimer', 'Supprimer les interventions du creneau')
	.option('--jour <jour>', 'Jour de la semaine (lundi a dimanche)')
	.option('--de <HH:MM>', 'Heure de debut (multiple de 30 minutes)')
	.option('-a <HH:MM>', 'Heure de fin, ecrite --a HH:MM comme dans le cahier (multiple de 30 minutes)')
	.option('--sortie <fichier.pla>', 'Fichier .pla a ecrire (par defaut, le fichier modifie)')
	.option('--dossier <dossier>', 'Dossier des autres plannings a verifier', { default: DOSSIER_PLANNINGS })
	.action(async ({ args, options }) => {
		const erreur = message => {
			console.error(`Erreur : ${message}`.red);
			process.exitCode = 1;
		};

		const ajout = options.ajouter !== undefined;
		if (ajout === Boolean(options.supprimer)) {
			return erreur('indiquez une action : --ajouter "<texte>" ou --supprimer.');
		}
		for (const nom of ['jour', 'de', 'a']) {
			if (options[nom] === undefined) return erreur(`parametre manquant : --${nom}.`);
		}
		if (options.sortie !== undefined && !String(options.sortie).endsWith('.pla')) {
			return erreur('le fichier de sortie doit avoir l\'extension .pla.');
		}

		let resultat;
		try {
			resultat = modifier.preparerModification({
				cible: String(args.cible),
				dossier: String(options.dossier),
				action: ajout ? 'ajouter' : 'supprimer',
				texte: options.ajouter,
				jour: options.jour,
				de: options.de,
				a: options.a
			});
		} catch (e) {
			return erreur(e.message);
		}

		if (resultat.verification) console.log(resultat.verification);
		resultat.avertissements.forEach(a => console.log(`[AVERTISSEMENT] ${a}`.yellow));

		if (resultat.refus) {
			resultat.refus.forEach(r => console.log(r.red));
			process.exitCode = 1;
			return;
		}
		if (ajout) console.log('Aucun conflit detecte.'.green);

		// SPEC_NF_6 : jamais d'écrasement sans confirmation explicite
		const sortie = options.sortie !== undefined ? String(options.sortie) : resultat.chemin;
		if (fs.existsSync(sortie)) {
			const ok = await confirmer(`Le fichier ${sortie} existe deja et sera remplace. Confirmer ? (o/n) : `);
			if (!ok) {
				console.log('Modification annulee : aucun fichier n\'a ete modifie.');
				return;
			}
		}

		try {
			modifier.enregistrer(sortie, resultat.contenu);
		} catch (e) {
			return erreur(`impossible d'ecrire ${sortie} (${e.message}).`);
		}
		console.log(resultat.resume);
		console.log(`Fichier ${sortie} enregistre.`.green);
	});

// Le cahier écrit l'heure de fin "--a HH:MM", mais Caporal refuse une option
// longue d'une seule lettre : "--a" est donc transmis sous la forme "-a".
const argv = process.argv.slice(2).flatMap(arg => {
	if (arg === '--a') return ['-a'];
	if (arg.startsWith('--a=')) return ['-a', arg.slice(4)];
	return [arg];
});

cli.run(argv);
