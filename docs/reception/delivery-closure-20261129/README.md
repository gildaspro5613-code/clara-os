# Clôture du candidat coordonné — 29 novembre 2026

Aucune publication, migration, sauvegarde, génération, Action ou livraison effectuée ici. Les 151 tests applicatifs reçus ne sont pas rejoués.

## Anomalie bloquante traitée localement

Une sélection native READ du Builder est une émission OpenAI avec un unique outil fonctionnel `clara_connector_read`, suivie du raisonnement et de la composition. La garde reçue refuse tout outil et son idempotence ne connaît que deux phases. Autoriser simplement `tools` produirait une collision ; ce n'est pas une solution sûre.

Le complément opt-in `clara.delivery-demonstration.v1` admet uniquement `github.repository.read` et `github.branch.list`, sous autorité native inchangée. Sélection : 350 tokens de sortie maximum ; raisonnement : 1 200 ; composition OS : 3 200, Live : 5 200. Comptage officiel de la requête entière, outils inclus, réservation avant émission, CAS PostgreSQL, refus sur résultat incertain et anti-rejeu conservés. Un compteur local ne peut pas remplacer PostgreSQL pour ce profil. Sans profil, le comportement reçu est conservé. Brain, personnalité, outils métier et Make ne sont pas modifiés.

La migration **034 préparée, non appliquée**, étend uniquement la fonction de validation existante pour cette troisième phase. Elle exige l'empreinte exacte de 033 avant remplacement ; elle ne rejoue pas 033, n'efface aucun registre et ne modifie aucun rôle. L'application exige à son tour l'empreinte exacte de 034 avant initialisation ou émission du nouveau profil. Les anciens registres et politiques restent immuables. Aucune migration Production autorisée.

Contrôles ciblés : **48 PASS, dont huit nouveaux cas**, aucun skip et zéro tentative réseau. Deux tests de sous-processus ont d'abord rencontré `EPERM` dans le sandbox ordinaire ; le défaut a été reproduit avec un enfant Node minimal, puis les mêmes tests ont passé avec la permission d'exécution locale nécessaire, sans modification de leurs assertions. Les reçus initiaux sont conservés. TypeScript PASS. Grammaire SQL et PL/pgSQL PASS ; **cela ne certifie pas 034 en PostgreSQL réel**, qui reste à recevoir uniquement sur la branche isolée.

## Démonstration unique proposée, pas l'ancienne phase A

`DEMONSTRATION.json` contient quatre demandes : deux READ natifs dans OS, puis deux échanges Live → OS → OpenAI sur la FT et le plan synthétiques déjà conservés. Le premier prépare deux variantes et leurs dépendances ; le second discute une adaptation et produit les propositions structurées. Les audits natifs et résultats des deux READ, sources, modèle, tokens, révisions, réponses et propositions sont requis. Aucun texte de réponse prédéfini ; aucune opération métier, création Stage automatique ou commande matérielle. Le Stage de test doit exister et être autorisé ; sa consultation ne vaut jamais sauvegarde.

Les deux sessions restent les sessions natives de leurs applications. Aucun transfert automatique OS → Live n'est revendiqué. Aucun résultat du Builder n'est injecté dans Live comme s'il y avait été lu nativement.

**BLOCKED avant génération :** réception isolée de 034 ; session utilisateur OS native et grants READ du projet synthétique non attestés ; vérifier les fonctions natives/Builder 032 existantes sans les installer implicitement. Réutiliser les mécanismes de connexion existants, sans nouveau jeton, copie de secrets Production ou nouvel environnement. L'authentification produit OS ↔ Live seule n'est pas une session utilisateur OS. L'ancien lanceur reste épinglé à son contrat de six tours et à l'empreinte 033 : **ne pas le lancer pour cette démonstration**, ne pas lui faire accepter silencieusement 034. Si son adaptation est nécessaire après réception des bindings, la limiter au contrat de cette démonstration ; aucun nouveau banc n'est autorisé par ce rapport.

## Budget proposé — aucun GO financier acquis

Au tarif GPT-5.5 reçu (5 USD/M entrée, 30 USD/M sortie), sans remise cache, avec au plus 12 000 tokens d'entrée par émission :

| Périmètre | Maximum API, majoration 10 % incluse |
| --- | ---: |
| Deux échanges Live, quatre émissions | 0,686400 USD HT |
| Deux READ OS, six émissions | 0,709500 USD HT |
| Total, dix émissions | **1,395900 USD HT** |

Les plafonds reçus 3 / 2,10 / 0,90 USD ne changent pas ; le nouveau profil est plus restrictif. Réserves distinctes : Actions 0,30 ; Neon 0,05 ; artefacts 0,01 USD HT. Total conditionnel avec taxe maximale 20 % : **2,107080 USD**, enveloppe proposée **2,11 USD**. Conditions : comptage officiel gratuit attesté avant requête authentifiée ; tier standard ; majoration fournisseur ≤10 % ; taxes ≤20 % ; deux REST READ GitHub dans l'allocation existante ; marge Actions et projet OpenAI actualisée, frais différés/incertains inclus. Les réserves infrastructure ne constituent pas des plafonds automatiques de facturation. Aucune autorisation de dépense n'est déduite de ce calcul. Nouveau GO et nouveau budgetRef obligatoires ; jamais le registre incertain antérieur.

## Publication préparée et build

Branches existantes : OS `fix/clara-os-operational-delivery-20261027`, tête observée `1766735c…`, ancêtre du candidat ; Live #361 `fix/transversal-context-stabilisation-20261117`, tête `30ff23ad…`, Draft. Aucun nouveau push ou PR. La branche OS est exclue des déploiements par `vercel.json` ; aucun workflow push déclaré ne la sélectionne et aucune PR ouverte sur cette tête n'a été trouvée. Les exclusions Live reçues sont conservées. Au GO de publication seulement : recontrôler les têtes et Lock branch, pousser les SHA exacts en fast-forward non forcé, reverrouiller et vérifier. Une éventuelle revue OS séparée relève de la séparation des dépôts, pas d'une modification des PR voix #281 ou Make #289.

Node 24 et ressources locales disponibles. Le contrôle HTTPS réel des polices est refusé par le proxy (CONNECT **403**) ; les deux domaines nécessaires sont `fonts.googleapis.com` et `fonts.gstatic.com`. Aucun build complet lancé, aucune police remplacée et aucune simulation de téléchargement. Après autorisation réseau de ces deux domaines dans l'environnement existant et conservation des commits, faire le build local final avec un environnement sans accès fournisseur ou base réelle. Les contrôles TypeScript et le build frontend déjà reçus sont conservés.

## Sauvegardes et livraison

GO sauvegardes relu : commentaire #7243140339, limites conditionnelles existantes 0,50 USD HT, 40 crédits Make, 1 Gio, 30 jours. **Arrêt avant extraction** : copie indépendante récupérée de la clé non attestée et bindings READ de l'exécuteur non disponibles dans cette tâche. La clé d'origine et le Codespace arrêté ne sont pas touchés. La confirmation est demandée uniquement sur le statut de la copie, jamais sur son contenu. Aucun snapshot, extraction, transfert ou restauration commencé ; aucune couverture de sauvegarde supposée.

Ordre unique : conservation protégée → build final et réception isolée du profil strict → sauvegardes fraîches restaurées et démonstration métier autorisée → décision finale → OS → API Live → frontend. Les points de retour et la conservation des jobs, révisions, données et résultats incertains restent ceux de `../functional-finalisation-20261128/DELIVERY.md`. Pas de rollback de données implicite, pas de rejeu.

**Décision : BLOCKED pour livraison**, avec préparation de publication et correctif de garde conservés localement. Les seuls GO suivants doivent nommer les SHA, les réglages réseau nécessaires, les bindings de test, la réception isolée 034 et l'enveloppe de démonstration avant toute émission. Fusion et déploiement restent soumis au GO final après preuves.
