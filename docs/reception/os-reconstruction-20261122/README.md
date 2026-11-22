# Reconstruction locale OS — 22 novembre 2026

Nouveau candidat sur `fbddadd6b8fd84083910450714e564763f7daaa9`.
Ce n'est pas la récupération à l'identique de `aee547c` : son historique de
75 tests et son build ne sont pas attribués à ce nouveau contenu.

## Sources et périmètre

Les trois patches conservés dans Live #361 au SHA
`15e875acaab39c8fdc7f93943cb192b9adff623f` ont été contrôlés par SHA-256
([provenance](PROVENANCE.json)). Seul le patch cumulatif a été appliqué :
codec de propositions natives, garde d'exécution sans autorisation implicite,
composition existante et garde OpenAI sur le transport SDK existant.
Les fichiers cognitifs restaurés restent identiques au patch archivé.

Le complément PostgreSQL est une reconstruction nouvelle, minimale, des
exigences conservées : journal commun OS/Live, réservations atomiques par CAS,
identité de run/politique immuable et refus de toute reprise incertaine.
Il n'introduit ni moteur cognitif, ni fournisseur, ni route applicative.

- `033_openai_reception_budget.sql` : table additive et protections contre
  effacement, diminution, réécriture de reçu et changement d'identité.
  Une réservation acquittée exige `synchronous_commit=on`.
- Adaptateur utilisant le transport `sql` OS existant. Chaque écriture vérifie
  version et propriétaire UUID. Aucun vol de verrou, expiration automatique,
  remboursement, reset, initialisation implicite ou repli vers un fichier.
- La réception native OS lie la portée après l'autorisation et la réservation
  natives. Les branches résultat enregistré/en cours ne repassent pas par le Brain.
- Hors activation explicite, comportement existant conservé. Deux marqueurs
  incomplets refusent avant émission. En mode commun, la valeur de
  `CLARA_OPENAI_RECEPTION_POLICY` est `postgres` et un run explicitement approuvé
  doit déjà être initialisé. Aucun run réel n'a été armé ici.

## Contrôles réellement exécutés

| Contrôle ciblé | Résultat | Limite |
|---|---|---|
| Garde archivée, vrai connecteur/SDK installé | 22 PASS | Fournisseur intercepté, aucune requête réelle |
| Contrats natifs, composition, garde Core, autorités | 52 PASS | Fixtures ; aucun nouveau parcours Production |
| Adaptateur PostgreSQL + SDK, concurrence/reprise/perte d'accusé | 18 PASS | Stockage SQL modélisé ; pas de PostgreSQL exécuté |
| Raccord chat natif OS, résultats persistés/en cours, refus 401/403/409 | 6 PASS | Handlers et portées natifs ; reçus SQL injectés |
| TypeScript complet, `tsc --noEmit --incremental false` | PASS | Aucun build Next.js relancé |
| Migration 033 : grammaires SQL et PL/pgSQL, pglast 7.24 | PASS | Analyse uniquement ; aucune migration appliquée |
| Compatibilité Live #361 | PASS structurel | Sept discriminants, schéma, rotation et cinq commandes LIGHT |

98 tests ciblés PASS, sans skip. Journaux dans [evidence/](evidence/).
Le premier passage du nouveau harnais avait 11 assertions en échec parce que
le SDK enveloppe les refus de transport dans `APIConnectionError.cause`.
Les assertions comparent désormais la cause précise ; les refus n'ont pas été
assouplis. Le journal initial est conservé, ainsi que le passage corrigé.
Les six tests du raccord natif étaient déjà PASS dans ce passage initial.
Les incompatibilités TypeScript initiales et une erreur de grammaire PL/pgSQL
ont été corrigées avant les validations finales.

Le reçu natif historique du run `44584491661` reste réutilisé ; il ne valide pas
la nouvelle migration. Aucun test général, build, fournisseur, CI ou migration
n'a été exécuté pour remplacer les preuves précédemment reçues.

## Borne financière préparée, non armée

Réservation intégrale avant comptage, puis comptage du corps effectivement envoyé
avant génération ; aucune libération de montant, y compris après succès.
Les retries du SDK reviennent dans la garde et sont refusés après incertitude.

- Live : six raisonnements ≤ 1 200 et six compositions ≤ 5 200 sorties,
  réservation maximale 2,0592 USD dans une sous-enveloppe de 2,10 USD.
- OS : trois raisonnements ≤ 1 200 et trois compositions ≤ 3 200 sorties,
  réservation maximale 0,8316 USD dans une sous-enveloppe de 0,90 USD.
- Total réservé maximal du scénario : 2,8908 USD ; plafond commun 3 USD.

Ce calcul réutilise les tarifs archivés (5/30 USD par million de tokens),
12 000 tokens d'entrée par appel, comptage gratuit et marge de 10 %.
Il n'est ni une attestation des tarifs actuels, ni une autorisation de dépense.
Le tarif et la gratuité du comptage doivent être attestés avant armement.

## Conditions restantes pour la réception cognitive réelle

1. Autorisation distincte de réception PostgreSQL isolée de la migration 033 :
   son atomicité réelle, ses triggers et les privilèges effectifs restent NON TESTÉS.
   Le rôle applicatif doit seulement recevoir les droits nécessaires au journal,
   sans DDL ni effacement. La migration ne crée ni rôle ni attribution de droits.
2. Rendre accessible un runtime déjà autorisé : réseau OpenAI, session utilisateur
   native, délégation OS/Live et bindings de stockage isolés. Aucun secret n'est
   demandé dans un chat ou inclus dans ce candidat.
3. Réviser tarifs/comptage, approuver et armer une politique immuable pour le dossier
   synthétique et les seuls tours choisis, puis donner le GO fournisseur distinct.
   Toute réservation incertaine reste bloquée pour examen humain, sans replay.

## Conservation et gouvernance

Branche locale isolée `rebuild/os-live-pg-budget-20261122`. Le paquet de passation
porte le SHA du nouveau commit, ses patches et un dépôt Git portable vérifié hors
du checkout. Il faut télécharger ce paquet pour une copie indépendante de cette
session ; aucune conservation externe n'est prétendue sans ce téléchargement.

Les checkouts OS et Live d'origine, Live #361 Draft, Make #289, les branches
vocales, les cockpits, les writers Stage et les protections Vercel sont inchangés.
Aucun push, nouvelle PR, fusion, Ready, déploiement, migration, secret ou donnée
réelle modifiée. La branche locale n'est pas autorisée à être publiée.

Verdict : préparation locale reçue ; réception PostgreSQL réelle et réception
cognitive NON EXÉCUTÉES. Aucun GO de livraison Production.
