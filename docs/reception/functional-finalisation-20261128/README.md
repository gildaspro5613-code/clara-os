# Candidat OS coordonné — 28 novembre 2026

Base récupérée et vérifiée : `7959b09f57eb5004600bd69229947ee806aef3ad`. Travail sur une branche locale dédiée ; aucun changement de Recovery, de Production ou des PR #281 et #289.

## Changements applicatifs

- Le codec des propositions Live reconnaît deux raccordements supplémentaires : calcul déterministe natif avec sauvegarde de son résultat/brouillon, et préparation de protocole exclusivement hors ligne. Il exige toujours le catalogue offert par Live, les sources, le projet, la préparation, la session et les révisions.
- Les nouvelles actions ne sont décrites au compositeur que si l'API Live les offre. La séquence OS puis API Live reste compatible avec l'ancien catalogue.
- Une réponse incomplète conserve sa partie naturelle mais ne laisse plus apparaître le marqueur ou le JSON d'une proposition Live. Aucun résultat partiel ne devient exécutable.
- Le sélecteur Connector Builder reçoit les paramètres des READ GitHub et Brevo déjà déclarés. Les connexions et identités restent résolues par le serveur. Les contrats du moteur GitHub historique sont inchangés.
- Un identifiant qui n'est pas un READ enregistré est écarté avant la sélection cognitive. Aucune nouvelle autorisation ni opération WRITE/SEND n'est introduite.

Le Brain, sa personnalité, les modèles, les plafonds de tokens, les contrats de délégation et les gardes budgétaires ne sont pas modifiés. Aucun appel fournisseur ajouté au parcours ordinaire Live. Les préparations de protocole ne sont pas des commandes matérielles.

## Contrôles

Les résultats détaillés et les empreintes des sources testées sont conservés dans `proofs/` : 12 nouveaux contrôles de raccordement, 16 contrôles existants de propositions/compositeur et 4 de sélection Builder, soit 32 tests distincts PASS. Les appels du compositeur et du sélecteur sont factices ; le blocage réseau constate zéro tentative externe. TypeScript du candidat : PASS.

Les 98 tests de reconstruction et la réception PostgreSQL 033 sont réutilisés, pas rejoués ni additionnés. Le build cloud historique n'est pas réattribué à ce nouveau contenu ; aucune nouvelle compilation cloud ni émission facturée.

## Limites reçues

Une seule réponse cognitive réelle a été reçue sur le parcours précédent. L'orchestration métier multitiers avec ce nouveau candidat n'est pas encore réceptionnée avec OpenAI. Les READ Builder nécessitent toujours une session native, les grants actuels et le rôle SQL dédié ; la présence d'un binding ne prouve pas un appel fournisseur réussi. Un contexte produit Live ne devient jamais une session native OS ou une autorisation SaaS implicite.

La garde de réception reste optionnelle et limitée au parcours approuvé : 3 USD global, 2,10 Live et 0,90 OS. Ce n'est pas un plafond général de Production. Les registres incertains antérieurs sont conservés. Toute nouvelle réception nécessite un nouveau GO, un périmètre compatible avec la politique budgétaire et une borne calculée sur les requêtes effectivement envoyées ; aucun ancien GO n'est rejoué.

Les PR vocales restent distinctes. Leur compatibilité statique est documentée côté Live ; leur intégration et leur réception microphone/fournisseur ne sont pas déclarées réalisées.

**État : candidat technique local testé, non publié. Réception métier complète et livraison Production : BLOCKED tant que les preuves réelles et les sauvegardes requises manquent.**
