#!/usr/bin/env node
// Point d'entrée : node adom.js <commande> [arguments] [options] (cahier, section 5.1)

const colors = require('colors');
const conflits = require('./conflits.js');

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
	});

cli.run(process.argv.slice(2));
