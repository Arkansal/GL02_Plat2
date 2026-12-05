#!/usr/bin/env node
// Point d'entrée de la CLI : node adom.js <commande> [arguments] [options]
// (cahier des charges, section 5.1).

const fs = require('fs');
const readline = require('readline');
require('colors');
const cli = require('@caporal/core').default;

const { version } = require('./package.json');
const conflits = require('./conflits.js');
const modifier = require('./modifier.js');
const stats = require('./stats.js');

// Dossier des plannings utilisé par défaut par les commandes modifier et stats.
const DOSSIER_PLANNINGS = './data_SujetA';

function erreur(message) {
	console.error(`Erreur : ${message}`.red);
	process.exitCode = 1;
}

// Pose une question fermée dans le terminal. Toute réponse autre que "o",
// y compris l'absence de réponse, vaut "non".
function confirmer(question) {
	return new Promise(resolve => {
		const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
		let reponse = '';
		rl.question(question, r => { reponse = r; rl.close(); });
		rl.on('close', () => resolve(reponse.trim().toLowerCase() === 'o'));
	});
}

// "--semaine 20" donne [20, 20] et "--semaines 21-52" donne [21, 52].
// Renvoie null si la saisie n'est pas une semaine ou une plage valide.
function lirePlageSemaines(options) {
	const texte = String(options.semaines !== undefined ? options.semaines : options.semaine).trim();
	const motif = options.semaines !== undefined ? /^(\d{1,2})-(\d{1,2})$/ : /^(\d{1,2})$/;
	const m = texte.match(motif);
	if (!m) return null;
	const debut = Number(m[1]);
	const fin = m[2] ? Number(m[2]) : debut;
	if (debut < 1 || fin > conflits.SEMAINE_MAX || debut > fin) return null;
	return [debut, fin];
}

cli.name('adom')
	.version(version)

	// SPEC_4 - Détecter les conflits entre plannings (section 5.5)
	.command('conflits', "Detecter les conflits entre plannings de domiciles et d'intervenants (SPEC_4)")
	.argument('<dossier>', 'Dossier de plannings .pla')
	.option('--semaine <n>', 'Numero de semaine ISO a analyser')
	.option('--semaines <a-b>', 'Plage de semaines a analyser, par exemple 21-52')
	.action(({ args, options }) => {
		if (options.semaine === undefined && options.semaines === undefined) {
			return erreur('Indiquez --semaine <n> ou --semaines <a-b>.');
		}
		const plage = lirePlageSemaines(options);
		if (!plage) {
			return erreur(`Numero de semaine invalide (attendu entre 1 et ${conflits.SEMAINE_MAX}, par exemple --semaine 20 ou --semaines 21-52).`);
		}

		let charge;
		try {
			charge = conflits.chargerDossier(args.dossier);
		} catch (e) {
			return erreur(e.message);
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
	.option('-a <HH:MM>', 'Heure de fin, saisie sous la forme --a HH:MM (multiple de 30 minutes)')
	.option('--sortie <fichier.pla>', 'Fichier .pla a ecrire (par defaut, le fichier modifie)')
	.option('--dossier <dossier>', 'Dossier des autres plannings a verifier', { default: DOSSIER_PLANNINGS })
	.action(async ({ args, options }) => {
		const ajout = options.ajouter !== undefined;
		if (ajout === Boolean(options.supprimer)) {
			return erreur('Indiquez une action : --ajouter "<texte>" ou --supprimer.');
		}
		for (const nom of ['jour', 'de', 'a']) {
			if (options[nom] === undefined) return erreur(`Parametre manquant : --${nom}.`);
		}
		if (options.sortie !== undefined && !String(options.sortie).endsWith('.pla')) {
			return erreur("Le fichier de sortie doit avoir l'extension .pla.");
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

		// SPEC_NF_6 : aucun fichier existant n'est remplacé sans confirmation explicite.
		const sortie = options.sortie !== undefined ? String(options.sortie) : resultat.chemin;
		if (fs.existsSync(sortie)) {
			const confirme = await confirmer(`Le fichier ${sortie} existe deja et sera remplace. Confirmer ? (o/n) : `);
			if (!confirme) {
				console.log("Modification annulee : aucun fichier n'a ete modifie.");
				return;
			}
		}

		try {
			modifier.enregistrer(sortie, resultat.contenu);
		} catch (e) {
			return erreur(`Impossible d'ecrire ${sortie} (${e.message}).`);
		}
		console.log(resultat.resume);
		console.log(`Fichier ${sortie} enregistre.`.green);
	})

	// SPEC_8 - Générer les visualisations du rapport d'activité (section 5.9)
	.command('stats', "Generer un graphique du rapport d'activite d'un domicile (SPEC_8)")
	.argument('<domicile>', 'Nom du domicile, par exemple Alberti')
	.option('--type <type>', 'interventions-semaine ou intervenants-jour')
	.option('--semaine <n>', 'Semaine ISO (pour intervenants-jour)')
	.option('--sortie <fichier>', 'Fichier image a creer (.svg ou .png)')
	.option('--annee <AAAA>', "Annee de reference, qui fixe le nombre de semaines ISO (52 ou 53) ; par defaut l'annee en cours")
	.option('--dossier <dossier>', 'Dossier des plannings', { default: DOSSIER_PLANNINGS })
	.action(async ({ args, options }) => {
		const type = options.type;
		if (type !== 'interventions-semaine' && type !== 'intervenants-jour') {
			return erreur('Indiquez --type interventions-semaine ou --type intervenants-jour.');
		}
		if (options.sortie === undefined) return erreur('Parametre manquant : --sortie <fichier.svg|fichier.png>.');
		const sortie = String(options.sortie);
		if (!/\.(svg|png)$/i.test(sortie)) return erreur("Le fichier de sortie doit avoir l'extension .svg ou .png.");

		const annee = options.annee === undefined ? new Date().getFullYear() : Number(options.annee);
		if (!/^\d{4}$/.test(String(annee))) return erreur(`Annee invalide : "${options.annee}" (format AAAA).`);
		const nbSemaines = stats.nombreSemainesISO(annee);

		let fichiers;
		try {
			const charge = conflits.chargerDossier(String(options.dossier));
			fichiers = stats.fichiersDuDomicile(String(args.domicile), charge.plannings, charge.rejets);
		} catch (e) {
			return erreur(e.message);
		}
		const nom = fichiers[0].nom;

		let specification;
		if (type === 'interventions-semaine') {
			const valeurs = stats.interventionsParSemaine(fichiers, annee);
			console.log(`Calcul du nombre d'interventions par semaine pour ${nom} (annee ${annee}, ${nbSemaines} semaines ISO) :`);
			const textes = valeurs.map(v => `S${v.semaine} : ${v.interventions === null ? 'non couverte' : v.interventions}`);
			for (let i = 0; i < textes.length; i += 10) console.log(textes.slice(i, i + 10).join(' | '));
			specification = stats.graphiqueInterventionsSemaine(nom, annee, valeurs);
		} else {
			if (options.semaine === undefined) return erreur('Parametre manquant : --semaine <n>.');
			const semaine = Number(options.semaine);
			if (!Number.isInteger(semaine) || semaine < 1 || semaine > nbSemaines) {
				return erreur(`Numero de semaine invalide : ${options.semaine} (l'annee ${annee} compte ${nbSemaines} semaines ISO).`);
			}
			const modele = stats.modeleDeLaSemaine(fichiers, semaine);
			if (!modele) return erreur(`Aucun planning de ${nom} ne couvre la semaine ${semaine}.`);

			const valeurs = stats.intervenantsParJour(modele);
			console.log(`Calcul du nombre d'intervenants par jour pour ${nom} (semaine ${semaine}) :`);
			const joursAffiches = stats.JOURS.map(j => j.charAt(0).toUpperCase() + j.slice(1));
			console.log(valeurs.map((n, i) => `${joursAffiches[i]} : ${n}`).join(' | '));
			specification = stats.graphiqueIntervenantsJour(nom, semaine, valeurs);
		}

		try {
			await stats.exporterGraphique(specification, sortie);
		} catch (e) {
			return erreur(`Impossible d'enregistrer le graphique ${sortie} : ${e.message}`);
		}
		console.log(`Graphique enregistre dans ${sortie}`);
	});

// Le cahier des charges note l'heure de fin "--a HH:MM", mais Caporal refuse
// une option longue d'une seule lettre : "--a" est transmis sous la forme "-a".
const argv = process.argv.slice(2).flatMap(arg => {
	if (arg === '--a') return ['-a'];
	if (arg.startsWith('--a=')) return ['-a', arg.slice(4)];
	return [arg];
});

cli.run(argv);
