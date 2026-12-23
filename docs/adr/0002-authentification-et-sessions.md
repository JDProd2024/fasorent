# ADR 0002 — Authentification : téléphone + OTP, sessions rotatives, MFA TOTP

- Statut : accepté (lot 1, 23 décembre 2026)
- Références : §2, §8.1, §13.1, §14.1 ; A-21, A-22

## Contexte

Au Burkina Faso, le numéro mobile est l'identifiant le plus répandu et le canal de vérification le plus fiable. Le cahier des charges exige Argon2id, une gestion sécurisée des sessions et le MFA pour les comptes sensibles.

## Décision

- **Identifiant** : numéro mobile au format E.164 (libphonenumber), un numéro sans indicatif est lu comme burkinabè. Les fixes sont refusés. Le pays du numéro doit être ouvert (`countries.isActive`).
- **Mot de passe** : Argon2id (19 Mio, 2 itérations, 1 fil), 8 caractères minimum sans règle de composition (NIST SP 800-63B). Un hachage factice égalise le temps de réponse quand le compte n'existe pas.
- **Vérification du téléphone** : code à 6 chiffres par SMS, 10 minutes, 5 essais, renvoi après 60 s, 5 envois par heure. Seule une empreinte HMAC poivrée est stockée (`otp_challenges`). Un numéro inscrit mais jamais vérifié peut être repris : seule compte la possession du téléphone.
- **Sessions** : jeton d'accès JWT HS256 de 15 minutes, lié à une ligne `sessions`. Le guard relit la session à chaque requête : déconnexion, suspension ou vol prennent effet immédiatement. Jeton de rafraîchissement opaque (256 bits) de 30 jours, stocké haché, à usage unique. Présenter un jeton déjà tourné révoque toutes les sessions du compte.
- **Verrouillage** : 5 échecs (mot de passe ou TOTP) verrouillent le compte 15 minutes ; limites de débit par IP en plus (10 connexions par minute, 5 envois de SMS par minute).
- **MFA** : TOTP (RFC 6238), secret chiffré en AES-256-GCM. Activé après confirmation d'un premier code ; un code ne sert qu'une fois (`users.mfaLastStep`). Une fois activé, toute connexion passe par `POST /auth/mfa/verify`. Les rôles `super_admin`, `admin` et `finance_agent` ne s'exercent qu'en session MFA.
- **Réponses sans oracle** : renvoi de code et mot de passe oublié répondent 202 dans tous les cas ; une erreur de connexion ne dit pas si le numéro existe.
- **SMS** : interface `SmsSender`. Le fournisseur `console` n'est accepté qu'en développement et en test ; en staging et en production, l'API refuse de démarrer sans prestataire réel (§1.4).

## Écarts assumés par rapport aux routes indicatives du §13.1

Routes ajoutées : `POST /auth/refresh`, `/auth/resend-verification`, `/auth/reset-password`, `/auth/mfa/setup`, `/auth/mfa/enable`, `/auth/mfa/verify`. `POST /auth/verify-phone` est publique : elle prend le numéro et le code, puis ouvre la session.

## Conséquences

- Une requête authentifiée coûte une lecture de session (index de clé primaire), acceptable au lancement ; un cache Redis pourra s'intercaler si les mesures l'exigent.
- Le site web stockera le jeton de rafraîchissement dans un cookie httpOnly via son serveur Next.js (lot 8) ; l'API le renvoie dans le corps pour le mobile.
