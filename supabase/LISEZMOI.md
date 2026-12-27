# Mettre les comptes en service

À faire une seule fois, dans cet ordre. Rien de tout ça n'est encore fait.

1. Créer un projet sur supabase.com, région de Paris ou d'Europe. Garder le mot de passe de la base chez soi.
2. **SQL Editor** : coller tout `supabase/schema.sql` et l'exécuter.
3. **SQL Editor** : déclarer le compte de Dylan, avec sa vraie adresse (ne pas l'écrire dans ce dépôt) :
   `insert into prive.invitations(email, role, nom) values ('ADRESSE', 'dylan', 'Dylan');`
4. **Authentication > Providers > Email** : laisser « Confirm email » activé. C'est obligatoire : sinon n'importe qui connaissant une adresse invitée pourrait prendre sa place. Mettre 10 caractères au minimum pour le mot de passe.
5. **Authentication > URL Configuration** : adresse du site `https://dlsbook.github.io/dylan-locksmith-appli/`, et la même dans les adresses de retour.
6. Comptes : soit brancher un service d'e-mail (**SMTP**), car celui de Supabase n'écrit qu'aux membres du projet ; soit créer chaque compte à la main dans **Authentication > Users > Add user**, avec la même adresse que l'invitation.
7. Mettre l'adresse du projet et la clé « publishable » dans `config.js`. **Jamais la clé « secret ».**
8. Se connecter une première fois avec le compte de Dylan, sur l'appareil où sont ses prix : ils sont repris tout seuls.

Tant que `config.js` est vide, l'appli reste la maquette d'exemple.

## Comment c'est protégé

- Les tables sont dans un schéma que Supabase n'expose pas. L'appli ne peut appeler que 19 fonctions, et chacune relit le rôle dans la base.
- Le rôle vient de l'invitation. Ce que dit le navigateur ou le formulaire d'inscription est ignoré.
- Les prix d'achat et codes fournisseur sont rangés à part et ne sont jamais envoyés à un technicien.
- Bloquer un technicien coupe l'accès au prochain appel, même s'il est encore connecté.

## Limites connues

- Sans réseau, la saisie attend dans l'appli ouverte. Si elle est fermée avant le retour du réseau, cette saisie est perdue.
- Un technicien sans droit sur les prix ne peut mettre que des prix fixés par Dylan, mais il pourrait, en trafiquant l'appli, coller le prix d'une pièce sous le nom d'une autre.
- Les photos sont dans la base : l'offre gratuite s'arrête à 500 Mo. Il faudra ensuite les ranger dans Supabase Storage.
- Numéros : ils repartent à 0001 chaque année. Avant de vraies factures, régler `prive.compteurs` pour suivre la numérotation existante.
- Documents des techniciens (Kbis, RIB…) : seul l'état est suivi, le fichier n'est pas envoyé.
- E-mails, positions et paiements restent simulés.

## Tests

`npm ci`, `npx playwright install chromium`, puis `npm test` (PostgreSQL nécessaire). La base et ses droits sont les vrais ; la connexion Supabase est imitée par `tests/local.js`.
