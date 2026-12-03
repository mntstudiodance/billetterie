// Google Apps Script — à coller dans le compte Gmail billetterie.mnt@gmail.com
// Lit les e-mails Assoconnect non traités et les envoie à la fonction Netlify.
const URL = 'https://VOTRE-SITE.netlify.app/.netlify/functions/assoconnect-import';
const SECRET = 'COLLEZ_ICI_LE_MEME_SECRET_QUE_SUR_NETLIFY';

function traiter() {
  const todo = GmailApp.getUserLabelByName('gala-traite') || GmailApp.createLabel('gala-traite');
  const check = GmailApp.getUserLabelByName('gala-a-verifier') || GmailApp.createLabel('gala-a-verifier');
  const threads = GmailApp.search(
    'from:app@infos-assoconnect.com subject:"Nouvelle inscription" -label:gala-traite -label:gala-a-verifier newer_than:30d', 0, 30);

  threads.forEach((thread) => {
    let allOk = true, needsCheck = false;
    thread.getMessages().forEach((msg) => {
      const res = UrlFetchApp.fetch(URL, {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-import-secret': SECRET },
        payload: JSON.stringify({
          messageId: msg.getId(), from: msg.getFrom(), subject: msg.getSubject(), text: msg.getPlainBody(),
        }),
      });
      let out = {};
      try { out = JSON.parse(res.getContentText()); } catch (e) {}
      if (res.getResponseCode() !== 200) { allOk = false; return; }          // erreur temporaire : on réessaiera
      if (out.status === 'unparsed' || (out.unknownCategories || []).length) needsCheck = true;
    });
    if (!allOk) return;
    thread.addLabel(needsCheck ? check : todo);
    if (needsCheck) MailApp.sendEmail(Session.getActiveUser().getEmail(),
      'Gala : e-mail Assoconnect à vérifier', 'Un e-mail n\'a pas pu être importé automatiquement (libellé gala-a-verifier). Saisissez la transaction à la main dans l\'admin.');
  });
}
