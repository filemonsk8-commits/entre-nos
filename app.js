import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { getFirestore, collection, addDoc, query, orderBy, onSnapshot, serverTimestamp, doc, setDoc, updateDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { getStorage, ref as storageRef, uploadBytesResumable, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";
import { getMessaging, getToken, onMessage, isSupported } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-messaging.js";
import { firebaseConfig } from "./firebase-config.js";

const configured = firebaseConfig.apiKey !== "COLE_SUA_API_KEY" && firebaseConfig.projectId !== "SEU_PROJECT_ID";
const $ = (id) => document.getElementById(id);
const authView = $("authView"), chatView = $("chatView"), pendingView = $("pendingView"), authStatus = $("authStatus");
const approvedUids = ["7XPrjKOzd7czUWdFwPLdPI63Hwu2", "3E0MnEx8kwclQ7sajJndriPJpZ62"];
const vapidKey = "BA1o3SI2iCWEiAqyOf8EjoX4bBVDQQdakDYhd8O_k99BpYH8dq-ogPwjmUGciSun5I2Jkeg7l-WOO2lU8bsgorc";
let signupMode = false;
let auth, db, storage, stopMessages, messaging;
let mediaRecorder = null, recordingChunks = [], recordingStartedAt = 0;
let soundEnabled = false, soundContext = null, initialMessagesLoaded = false;

function loadSoundPreference(user) {
  soundEnabled = localStorage.getItem("entre-nos-sound-" + user.uid) === "on";
  const button = $("soundToggle");
  if (button) { button.textContent = soundEnabled ? "♫ Som ligado" : "♫ Som desligado"; button.setAttribute("aria-pressed", String(soundEnabled)); }
}
function playIncomingSound() {
  if (!soundEnabled || !soundContext || soundContext.state !== "running") return;
  const oscillator = soundContext.createOscillator();
  const gain = soundContext.createGain();
  oscillator.type = "sine"; oscillator.frequency.setValueAtTime(660, soundContext.currentTime);
  oscillator.frequency.setValueAtTime(880, soundContext.currentTime + 0.10);
  gain.gain.setValueAtTime(0.0001, soundContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.12, soundContext.currentTime + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, soundContext.currentTime + 0.24);
  oscillator.connect(gain); gain.connect(soundContext.destination);
  oscillator.start(); oscillator.stop(soundContext.currentTime + 0.25);
}
function applyThemePreference() {
  const saved = localStorage.getItem("entre-nos-theme") || "dark";
  document.documentElement.dataset.theme = saved;
  const button = $("themeToggle");
  if (button) {
    button.textContent = saved === "light" ? "☾ Tema escuro" : "☀ Tema claro";
    button.setAttribute("aria-pressed", String(saved === "light"));
  }
}
function loadProfilePhoto() {
  const user = auth?.currentUser;
  const avatar = $("profilePhotoButton");
  if (!user || !avatar) return;
  const name = $("profileName");
  if (name) name.textContent = displayName(user.uid);
  const saved = localStorage.getItem("entre-nos-avatar-" + user.uid);
  avatar.style.backgroundImage = saved ? `url("${saved}")` : "";
  avatar.classList.toggle("has-photo", !!saved);
  avatar.textContent = saved ? "" : "♡";
}
function displayName(uid) {
  if (uid === "7XPrjKOzd7czUWdFwPLdPI63Hwu2") return "Eduardo";
  if (uid === "3E0MnEx8kwclQ7sajJndriPJpZ62") return "Nádia";
  return "Entre Nós";
}

applyThemePreference();
$("profilePhotoButton")?.addEventListener("click", () => $("profilePhotoInput")?.click());
$("profilePhotoInput")?.addEventListener("change", async event => {
  const file = event.target.files?.[0];
  const user = auth?.currentUser;
  if (!file || !user) return;
  if (!file.type.startsWith("image/")) { alert("Escolha um arquivo de imagem."); return; }
  if (file.size > 8 * 1024 * 1024) { alert("A imagem deve ter até 8 MB."); event.target.value = ""; return; }
  try {
    const source = await createImageBitmap(file);
    const scale = Math.min(1, 320 / Math.max(source.width, source.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    const compact = canvas.toDataURL("image/jpeg", 0.78);
    localStorage.setItem("entre-nos-avatar-" + user.uid, compact);
    loadProfilePhoto();
    source.close();
  } catch { alert("Não foi possível processar essa imagem neste aparelho."); }
  event.target.value = "";
});
$("themeToggle")?.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  localStorage.setItem("entre-nos-theme", next);
  applyThemePreference();
});

if (configured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  storage = getStorage(app);
  // Registra o service worker também quando o usuário ainda não ativou push.
  // Assim o shell do PWA pode ser atualizado e armazenado para abertura básica offline.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./firebase-messaging-sw.js")
      .then(registration => { if (navigator.onLine) registration.update().catch(() => {}); })
      .catch(error => console.warn("Não foi possível registrar o service worker:", error));
  }
  isSupported().then(supported => { if (supported) { messaging = getMessaging(app); onMessage(messaging, payload => { if (Notification.permission === "granted") new Notification(payload.notification?.title || "Entre Nós", { body: payload.notification?.body || "Você recebeu uma nova mensagem.", icon: "./icon.svg" }); }); } }).catch(() => {});
  onAuthStateChanged(auth, user => {
    const approved = !!user && approvedUids.includes(user.uid);
    authView.classList.toggle("hidden", !!user);
    chatView.classList.toggle("hidden", !approved);
    pendingView.classList.toggle("hidden", !user || approved);
    if (approved) {
      $("userLabel").textContent = displayName(user.uid) + " • Conectado";
      $("enableNotifications").classList.remove("hidden");
      refreshNotificationStatus(user);
      restoreDraft(user);
      loadFavorites();
      loadProfilePhoto();
      loadSoundPreference(user);
      listenMessages();
    } else {
      if (stopMessages) { stopMessages(); stopMessages = null; }
      $("enableNotifications").classList.add("hidden");
      if (user) $("pendingUid").textContent = user.uid;
    }
  });
} else {
  authStatus.textContent = "Falta conectar o aplicativo ao seu projeto Firebase.";
  $("loginButton").disabled = true;
}

$("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!configured) return;
  $("loginButton").disabled = true;
  authStatus.textContent = signupMode ? "Criando sua conta..." : "Entrando...";
  try {
    const email = $("email").value.trim(), password = $("password").value;
    if (signupMode) await createUserWithEmailAndPassword(auth, email, password);
    else await signInWithEmailAndPassword(auth, email, password);
  } catch (error) { authStatus.textContent = friendlyError(error); }
  finally { $("loginButton").disabled = false; }
});

$("signupToggle").addEventListener("click", () => {
  signupMode = !signupMode;
  $("loginButton").textContent = signupMode ? "Criar conta" : "Entrar";
  $("signupToggle").textContent = signupMode ? "Já tenho conta — entrar" : "Primeiro acesso? Criar conta";
  $("authHeading").textContent = signupMode ? "Vamos criar seu acesso." : "Que bom ter você aqui.";
  $("authSubtitle").textContent = signupMode ? "Cadastre seu e-mail e crie uma senha segura." : "Entre no espaço privado de vocês dois.";
  $("password").autocomplete = signupMode ? "new-password" : "current-password";
  authStatus.textContent = signupMode ? "Após o cadastro, o acesso ficará aguardando aprovação." : "";
});

$("pendingLogout").addEventListener("click", () => signOut(auth));
$("copyUid").addEventListener("click", async () => {
  const value = $("pendingUid").textContent;
  try {
    await navigator.clipboard.writeText(value);
    $("copyUid").textContent = "UID copiado!";
  } catch {
    $("copyUid").textContent = "Selecione e copie o código acima.";
  }
});

$("logoutButton").addEventListener("click", () => signOut(auth));

async function saveNotificationToken(user) {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    throw new Error("Este navegador não oferece suporte a notificações neste modo.");
  }
  const registration = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
  if (!messaging) messaging = getMessaging(auth.app);
  const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error("Não foi possível gerar o token de notificações.");
  await setDoc(doc(db, "pushTokens", user.uid), {
    token, uid: user.uid, updatedAt: serverTimestamp()
  });
}

async function refreshNotificationStatus(user) {
  const button = $("enableNotifications");
  if (!("Notification" in window)) return;
  if (Notification.permission === "granted") {
    button.disabled = true;
    button.textContent = "Verificando notificações...";
    try {
      await saveNotificationToken(user);
      button.textContent = "Notificações ativadas ✓";
    } catch (error) {
      button.disabled = false;
      button.textContent = "Tentar ativar novamente";
      console.warn("Não foi possível atualizar o token de notificações:", error);
    }
  } else if (Notification.permission === "denied") {
    button.disabled = true;
    button.textContent = "Permita notificações nas configurações do navegador";
  } else {
    button.disabled = false;
    button.textContent = "Ativar notificações";
  }
}

$("enableNotifications").addEventListener("click", async () => {
  const button = $("enableNotifications");
  button.disabled = true;
  button.textContent = "Ativando...";
  try {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      throw new Error("Este navegador não oferece suporte a notificações neste modo.");
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      throw new Error("A permissão atual é: " + permission + ". Verifique as permissões do site no navegador.");
    }
    await saveNotificationToken(auth.currentUser);
    button.textContent = "Notificações ativadas ✓";
  } catch (error) {
    button.disabled = false;
    button.textContent = "Ativar notificações";
    alert(error.message || "Não foi possível ativar as notificações.");
  }
});

let cachedMessages = [];
let replyTarget = null;
let favoriteIds = new Set();
let showOnlyFavorites = false;
function loadFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem("entre-nos-favorites-" + auth.currentUser.uid) || "[]");
    favoriteIds = new Set(Array.isArray(saved) ? saved : []);
  } catch { favoriteIds = new Set(); }
}
function saveFavorites() {
  try {
    localStorage.setItem("entre-nos-favorites-" + auth.currentUser.uid, JSON.stringify([...favoriteIds]));
  } catch { alert("Não foi possível salvar as favoritas neste aparelho."); }
}
function renderMessages() {
  const box = $("messages");
  const term = ($("messageSearch")?.value || "").trim().toLocaleLowerCase("pt-BR");
  const normalMessages = cachedMessages.filter(item => item.data.type !== "reaction");
  const filtered = normalMessages.filter(item => {
    const d = item.data;
    const matchesSearch = !term || String(d.text || "").toLocaleLowerCase("pt-BR").includes(term) ||
      String(d.senderName || d.senderEmail || "").toLocaleLowerCase("pt-BR").includes(term);
    return matchesSearch && (!showOnlyFavorites || favoriteIds.has(item.id));
  });
  const count = $("messageCount");
  if (count) {
    const hasFilter = !!term || showOnlyFavorites;
    count.textContent = hasFilter
      ? `Mostrando ${filtered.length} de ${normalMessages.length}`
      : `${normalMessages.length} ${normalMessages.length === 1 ? "mensagem" : "mensagens"}`;
  }
  const clearSearch = $("clearSearch");
  if (clearSearch) clearSearch.classList.toggle("hidden", !term);
  box.innerHTML = "";
  if (!cachedMessages.length) {
    const empty = document.createElement("div"); empty.className = "empty";
    empty.textContent = "Suas conversas aparecerão aqui. Envie a primeira mensagem. 💙"; box.append(empty); return;
  }
  if (!filtered.length) {
    const empty = document.createElement("div"); empty.className = "empty";
    empty.textContent = "Nenhuma mensagem encontrada para essa busca."; box.append(empty); return;
  }
  let previousDay = "";
  filtered.forEach(({id, data}) => {
    const date = data.createdAt?.toDate ? data.createdAt.toDate() : null;
    const dayKey = date ? date.toLocaleDateString("pt-BR") : "";
    if (dayKey && dayKey !== previousDay) {
      const separator = document.createElement("div");
      separator.className = "date-separator";
      separator.textContent = date.toLocaleDateString("pt-BR", { weekday:"long", day:"2-digit", month:"long", year:"numeric" });
      box.append(separator);
      previousDay = dayKey;
    }
    const bubble = document.createElement("div");
    bubble.className = "bubble" + (data.uid === auth.currentUser?.uid ? " mine" : "");
    if (data.replyTo) {
      const quote = document.createElement("div");
      quote.className = "reply-quote";
      quote.textContent = "↪ " + (data.replyTo.sender || "Mensagem") + ": " + data.replyTo.text;
      bubble.append(quote);
    }
    const body = document.createElement("div");
    if (data.type === "image" && data.attachment?.url) {
      const image = document.createElement("img");
      image.src = data.attachment.url; image.alt = data.attachment.name || "Fotografia compartilhada";
      image.loading = "lazy"; image.style.cssText = "display:block;max-width:100%;max-height:360px;border-radius:12px;object-fit:contain;margin-bottom:6px";
      image.addEventListener("click", () => window.open(data.attachment.url, "_blank", "noopener"));
      body.append(image);
    } else if (data.type === "audio" && data.attachment?.url) {
      const audio = document.createElement("audio"); audio.controls = true; audio.preload = "metadata"; audio.src = data.attachment.url; audio.style.cssText = "display:block;max-width:100%;width:260px;margin:5px 0"; body.append(audio);
    } else if (data.type === "video" && data.attachment?.url) {
      const video = document.createElement("video"); video.controls = true; video.preload = "metadata"; video.src = data.attachment.url; video.style.cssText = "display:block;max-width:100%;max-height:360px;border-radius:12px;margin:5px 0"; body.append(video);
    } else if (data.type === "document" && data.attachment?.url) {
      const link = document.createElement("a"); link.href = data.attachment.url; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "📎 " + (data.attachment.name || "Abrir documento"); link.style.cssText = "display:inline-block;padding:10px 12px;border-radius:10px;background:var(--panel2);margin:5px 0"; body.append(link);
    } else if (data.type === "letter" || data.type === "memory") {
      const note = document.createElement("div"); note.className = "special-note " + data.type;
      const heading = document.createElement("strong"); heading.textContent = data.type === "letter" ? "✉ Carta especial" : "♡ Nossa lembrança";
      const title = document.createElement("div"); title.className = "special-note-title"; title.textContent = data.title || (data.type === "letter" ? "Uma carta para você" : "Um momento nosso");
      note.append(heading, title); body.append(note);
    }
    const rawText = String(data.text || "");
    const urlPattern = /(https:\/\/[^\s]+|www\.[^\s]+)/gi;
    let lastIndex = 0, match;
    while ((match = urlPattern.exec(rawText)) !== null) {
      body.append(document.createTextNode(rawText.slice(lastIndex, match.index)));
      const anchor = document.createElement("a");
      const href = match[0].startsWith("www.") ? "https://" + match[0] : match[0];
      anchor.href = href; anchor.textContent = match[0];
      anchor.target = "_blank"; anchor.rel = "noopener noreferrer";
      body.append(anchor); lastIndex = urlPattern.lastIndex;
    }
    body.append(document.createTextNode(rawText.slice(lastIndex)));
    if (data.type === "letter" || data.type === "memory") body.classList.add("special-note-body");
    const meta = document.createElement("small"); meta.textContent = displayName(data.uid);
    const time = document.createElement("small");
    if (data.createdAt?.toDate) time.textContent = data.createdAt.toDate().toLocaleString("pt-BR", { day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit" });
    if (data.editedAt) time.textContent += " · editada";
    const copy = document.createElement("button");
    copy.type = "button"; copy.className = "copy-message"; copy.textContent = "Copiar";
    copy.setAttribute("aria-label", "Copiar esta mensagem");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(data.text || "");
        copy.textContent = "Copiado ✓";
        setTimeout(() => { copy.textContent = "Copiar"; }, 1600);
      } catch {
        copy.textContent = "Não foi possível copiar";
      }
    });
    const actions = document.createElement("div");
    actions.className = "message-actions";
    const reply = document.createElement("button");
    reply.type = "button"; reply.className = "message-action"; reply.textContent = "Responder";
    reply.addEventListener("click", () => {
      const source = cachedMessages.find(item => item.data === data);
      replyTarget = { id: source?.id || "", sender: displayName(data.uid), text: String(data.text || "").slice(0,180) };
      showReplyPreview();
      $("messageInput").focus();
    });
    actions.append(reply);
    if (data.uid === auth.currentUser?.uid && data.type !== "reaction") {
      const edit = document.createElement("button");
      edit.type = "button"; edit.className = "message-action"; edit.textContent = "Editar";
      edit.addEventListener("click", async () => {
        const revised = window.prompt("Edite sua mensagem:", String(data.text || ""));
        if (revised === null) return;
        const clean = revised.trim();
        if (!clean) { alert("A mensagem não pode ficar vazia."); return; }
        if (clean.length > 4000) { alert("A mensagem ultrapassa 4.000 caracteres."); return; }
        if (clean === String(data.text || "")) return;
        try {
          await updateDoc(doc(db, "messages", id), { text: clean, editedAt: serverTimestamp() });
        } catch (error) {
          alert("Não foi possível editar. As regras atuais do Firestore podem não permitir alterações.");
        }
      });
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "message-action"; remove.textContent = "Apagar";
      remove.addEventListener("click", async () => {
        if (!window.confirm("Apagar esta mensagem? Essa ação não pode ser desfeita.")) return;
        try {
          await deleteDoc(doc(db, "messages", id));
          favoriteIds.delete(id);
          saveFavorites();
        } catch (error) {
          alert("Não foi possível apagar. As regras atuais do Firestore podem não permitir exclusões.");
        }
      });
      actions.append(edit, remove);
    }
    const sourceForFavorite = { id, data };
    const favorite = document.createElement("button");
    favorite.type = "button";
    favorite.className = "message-action";
    const isFavorite = !!sourceForFavorite && favoriteIds.has(sourceForFavorite.id);
    favorite.textContent = isFavorite ? "★ Favorita" : "☆ Favoritar";
    favorite.setAttribute("aria-label", isFavorite ? "Remover das favoritas" : "Adicionar às favoritas");
    favorite.addEventListener("click", () => {
      if (!sourceForFavorite) return;
      if (favoriteIds.has(sourceForFavorite.id)) favoriteIds.delete(sourceForFavorite.id);
      else favoriteIds.add(sourceForFavorite.id);
      saveFavorites();
      renderMessages();
    });
    actions.append(favorite);
    const reactionBar = document.createElement("div");
    reactionBar.className = "reaction-bar";
    ["❤️","😂","👍","🥰","🙏"].forEach(emoji => {
      const reactionButton = document.createElement("button");
      reactionButton.type = "button"; reactionButton.className = "reaction-button";
      const source = cachedMessages.find(item => item.data === data);
      const count = cachedMessages.filter(item => item.data.type === "reaction" && item.data.targetMessageId === source?.id && item.data.emoji === emoji).length;
      reactionButton.textContent = emoji + (count ? " " + count : "");
      reactionButton.setAttribute("aria-label", "Reagir com " + emoji);
      reactionButton.addEventListener("click", async () => {
        if (!source) return;
        const alreadyReacted = cachedMessages.some(item => item.data.type === "reaction" && item.data.targetMessageId === source.id && item.data.emoji === emoji && item.data.uid === auth.currentUser.uid);
        if (alreadyReacted) return;
        try {
          await addDoc(collection(db, "messages"), { type:"reaction", targetMessageId:source.id, emoji, uid:auth.currentUser.uid, senderName:auth.currentUser.email || "Entre Nós", createdAt:serverTimestamp() });
        } catch (error) { alert("Não foi possível registrar a reação. Confira as permissões do Firestore."); }
      });
      reactionBar.append(reactionButton);
    });
    actions.append(reactionBar);
    bubble.append(body, meta, time, copy, actions); box.append(bubble);
  });
  if (!term && !showOnlyFavorites) box.scrollTop = box.scrollHeight;
}
function showReplyPreview() {
  const preview = $("replyPreview");
  if (!preview) return;
  preview.innerHTML = "";
  if (!replyTarget) { preview.classList.add("hidden"); return; }
  preview.classList.remove("hidden");
  const label = document.createElement("span");
  label.textContent = "Respondendo a " + replyTarget.sender + ": " + replyTarget.text;
  const cancel = document.createElement("button");
  cancel.type = "button"; cancel.className = "message-action"; cancel.textContent = "Cancelar";
  cancel.addEventListener("click", () => { replyTarget = null; showReplyPreview(); });
  preview.append(label, cancel);
}

$("soundToggle")?.addEventListener("click", async () => {
  const user = auth?.currentUser;
  if (!user) return;
  soundEnabled = !soundEnabled;
  localStorage.setItem("entre-nos-sound-" + user.uid, soundEnabled ? "on" : "off");
  if (soundEnabled) {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) { soundContext ||= new AudioContextClass(); await soundContext.resume(); }
    } catch {}
  }
  loadSoundPreference(user);
});

function listenMessages() {
  if (stopMessages) stopMessages();
  initialMessagesLoaded = false;
  const q = query(collection(db, "messages"), orderBy("createdAt", "asc"));
  stopMessages = onSnapshot(q, snapshot => {
    const nextMessages = snapshot.docs.map(docSnap => ({ id: docSnap.id, data: docSnap.data() }));
    if (initialMessagesLoaded) {
      const known = new Set(cachedMessages.map(item => item.id));
      if (nextMessages.some(item => !known.has(item.id) && item.data.type !== "reaction" && item.data.uid !== auth.currentUser?.uid)) playIncomingSound();
    }
    cachedMessages = nextMessages;
    initialMessagesLoaded = true;
    renderMessages();
  }, error => { $("messages").textContent = "Não foi possível carregar as mensagens. Verifique as regras do Firestore."; });
}
$("messageSearch")?.addEventListener("input", renderMessages);
$("clearSearch")?.addEventListener("click", () => {
  const search = $("messageSearch");
  if (!search) return;
  search.value = "";
  search.focus();
  renderMessages();
});
$("favoritesToggle")?.addEventListener("click", () => {
  showOnlyFavorites = !showOnlyFavorites;
  $("favoritesToggle").textContent = showOnlyFavorites ? "Ver conversa" : "★ Favoritas";
  $("favoritesToggle").setAttribute("aria-pressed", String(showOnlyFavorites));
  renderMessages();
});

const messagesBox = $("messages");
const jumpButton = $("jumpToLatest");
if (messagesBox && jumpButton) {
  messagesBox.addEventListener("scroll", () => {
    const away = messagesBox.scrollHeight - messagesBox.scrollTop - messagesBox.clientHeight > 140;
    jumpButton.classList.toggle("hidden", !away);
  });
  jumpButton.addEventListener("click", () => {
    messagesBox.scrollTo({ top: messagesBox.scrollHeight, behavior: "smooth" });
    jumpButton.classList.add("hidden");
  });
}

function downloadConversation(format) {
  if (!cachedMessages.length) {
    alert("Ainda não há mensagens para exportar.");
    return;
  }
  const dateTag = new Date().toISOString().slice(0,10);
  const messages = cachedMessages.filter(item => item.data.type !== "reaction");
  const reactions = cachedMessages.filter(item => item.data.type === "reaction");
  let content, mime, extension;
  if (format === "json") {
    const payload = {
      app: "Entre Nós",
      exportedAt: new Date().toISOString(),
      messages: messages.map(({id, data}) => ({
        id, text: String(data.text || ""),
        favorite: favoriteIds.has(id),
        sender: data.senderName || data.senderEmail || "Entre Nós",
        senderUid: data.uid || null,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : null,
        replyTo: data.replyTo || null,
        reactions: reactions.filter(r => r.data.targetMessageId === id).map(r => ({
          emoji: r.data.emoji, sender: r.data.senderName || "Entre Nós",
          uid: r.data.uid || null
        }))
      }))
    };
    content = JSON.stringify(payload, null, 2);
    mime = "application/json;charset=utf-8";
    extension = "json";
  } else {
    const lines = ["ENTRE NÓS — CÓPIA DA CONVERSA", "Exportado em: " + new Date().toLocaleString("pt-BR"), ""];
    messages.forEach(({id, data}) => {
      const date = data.createdAt?.toDate ? data.createdAt.toDate().toLocaleString("pt-BR") : "Data não disponível";
      const sender = data.senderName || data.senderEmail || "Entre Nós";
      lines.push("[" + date + "] " + sender + ":");
      if (data.replyTo) lines.push("  ↪ Respondendo a " + data.replyTo.sender + ": " + data.replyTo.text);
      lines.push(String(data.text || ""));
      const related = reactions.filter(r => r.data.targetMessageId === id);
      if (related.length) lines.push("  Reações: " + related.map(r => r.data.emoji).join(" "));
      lines.push("");
    });
    content = "\uFEFF" + lines.join("\n");
    mime = "text/plain;charset=utf-8";
    extension = "txt";
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "entre-nos-conversa-" + dateTag + "." + extension;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("exportConversation")?.addEventListener("click", () => downloadConversation("txt"));
$("exportJson")?.addEventListener("click", () => downloadConversation("json"));

function updateConnectionStatus() {
  const el = $("connectionStatus");
  if (!el) return;
  const online = navigator.onLine;
  el.textContent = online ? "Conectado à internet" : "Sem internet";
  el.classList.toggle("offline", !online);
  if (!online) setSendStatus("Sem internet. Seus rascunhos continuam salvos neste aparelho.", "warning");
  else if ($("sendStatus")?.dataset.state === "warning") setSendStatus("Conexão restabelecida. Você já pode enviar mensagens.", "success");
}
window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);
updateConnectionStatus();

const emojiButton = $("emojiButton");
const emojiPicker = $("emojiPicker");
const emojiList = ["😀","😂","🥰","😍","😘","❤️","💕","💙","💜","💋","😊","😉","🥹","🤗","🌹","✨","🙏","☀️","🌙","☕","🎶","🫶"];
if (emojiButton && emojiPicker) {
  emojiList.forEach(emoji => {
    const item = document.createElement("button");
    item.type = "button"; item.className = "emoji-choice"; item.textContent = emoji;
    item.setAttribute("aria-label", "Inserir " + emoji);
    item.addEventListener("click", () => {
      const input = $("messageInput");
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0,start) + emoji + input.value.slice(end);
      input.focus();
      const cursor = start + emoji.length;
      input.setSelectionRange(cursor,cursor);
      emojiPicker.classList.add("hidden");
      emojiButton.setAttribute("aria-expanded","false");
    });
    emojiPicker.append(item);
  });
  emojiButton.addEventListener("click", () => {
    const open = emojiPicker.classList.toggle("hidden") === false;
    emojiButton.setAttribute("aria-expanded", String(open));
  });
}

function setSendStatus(message, state = "info") {
  const status = $("sendStatus");
  if (!status) return;
  status.textContent = message;
  status.dataset.state = state;
}
async function uploadAndSendMedia(file, kind) {
  if (!auth?.currentUser || !file) return;
  if (!navigator.onLine) { setSendStatus("Sem internet. Conecte-se para enviar o arquivo.", "warning"); return; }
  const limits = { image: 8, audio: 15, video: 30, document: 20 };
  const max = (limits[kind] || 15) * 1024 * 1024;
  if (file.size > max) { alert("Este arquivo ultrapassa o limite de " + limits[kind] + " MB."); return; }

  const toolbarButtons = [...document.querySelectorAll(".media-toolbar button")];
  toolbarButtons.forEach(button => button.disabled = true);
  const labels = { image:"fotografia", audio:"áudio", video:"vídeo", document:"documento" };
  const label = labels[kind] || "arquivo";
  let stage = "upload";
  let uploadTask = null;
  let timeoutId = null;
  setSendStatus("Preparando " + label + "…", "info");

  try {
    const fallbackNames = { image:"fotografia.jpg", audio:"mensagem-de-voz.webm", video:"video.mp4", document:"documento" };
    const safeName = (file.name || fallbackNames[kind] || "arquivo").replace(/[^a-zA-Z0-9._-]/g, "_");
    const uid = auth.currentUser.uid;
    const path = `conversation/${uid}/${Date.now()}-${safeName}`;
    const target = storageRef(storage, path);
    const metadata = { contentType: file.type || (kind === "image" ? "image/jpeg" : kind === "video" ? "video/mp4" : kind === "audio" ? "audio/webm" : "application/octet-stream") };

    uploadTask = uploadBytesResumable(target, file, metadata);
    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        if (timeoutId) clearTimeout(timeoutId);
        fn(value);
      };
      timeoutId = setTimeout(() => {
        uploadTask.cancel();
        finish(reject, new Error("O envio demorou mais de 2 minutos. Verifique a conexão e tente novamente."));
      }, 120000);
      uploadTask.on("state_changed", snapshot => {
        const percent = snapshot.totalBytes ? Math.round(snapshot.bytesTransferred / snapshot.totalBytes * 100) : 0;
        const mb = (snapshot.bytesTransferred / 1048576).toFixed(1);
        const total = (snapshot.totalBytes / 1048576).toFixed(1);
        setSendStatus("Enviando " + label + "… " + percent + "% (" + mb + "/" + total + " MB)", "info");
      }, error => finish(reject, error), () => finish(resolve));
    });

    stage = "url";
    setSendStatus("Arquivo enviado. Preparando anexo…", "info");
    const url = await getDownloadURL(uploadTask.snapshot.ref);

    stage = "message";
    await addDoc(collection(db, "messages"), {
      type: kind, text: "", uid, senderEmail: auth.currentUser.email || "",
      senderName: displayName(uid),
      attachment: { url, path, name: safeName, contentType: file.type || "" },
      createdAt: serverTimestamp()
    });
    setSendStatus((labels[kind] || "Arquivo") + " enviado e exibido na conversa.", "success");
  } catch (error) {
    console.warn("Falha ao enviar mídia (" + stage + "):", error);
    const code = error?.code || "";
    let message;
    if (stage === "upload") {
      message = code === "storage/unauthorized"
        ? "O Firebase Storage recusou o acesso. As regras de armazenamento precisam permitir o envio para este usuário."
        : code === "storage/canceled"
          ? "Envio cancelado ou interrompido. Tente novamente com uma conexão estável."
          : "Falha no upload" + (code ? " (" + code + ")" : "") + ": " + (error?.message || "verifique a conexão.");
    } else if (stage === "url") {
      message = "O arquivo chegou ao armazenamento, mas não foi possível gerar o link do anexo" + (code ? " (" + code + ")" : "") + ".";
    } else {
      message = "O arquivo foi enviado, mas o registro da mensagem foi recusado" + (code ? " (" + code + ")" : "") + ". Verifique as regras do Firestore.";
    }
    setSendStatus(message, "error");
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    toolbarButtons.forEach(button => button.disabled = false);
  }
}

$("sendMediaPhoto")?.addEventListener("click", () => $("mediaPhotoInput")?.click());
$("mediaPhotoInput")?.addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (file) await uploadAndSendMedia(file, "image");
  event.target.value = "";
});
$("sendMediaVideo")?.addEventListener("click", () => $("mediaVideoInput")?.click());
$("mediaVideoInput")?.addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (file) {
    if (!file.type.startsWith("video/")) alert("Escolha um arquivo de vídeo.");
    else await uploadAndSendMedia(file, "video");
  }
  event.target.value = "";
});
$("sendMediaDocument")?.addEventListener("click", () => $("mediaDocumentInput")?.click());
$("mediaDocumentInput")?.addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (file) await uploadAndSendMedia(file, "document");
  event.target.value = "";
});
$("recordAudio")?.addEventListener("click", async () => {
  const button = $("recordAudio");
  if (mediaRecorder?.state === "recording") { mediaRecorder.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { alert("Este navegador não permite gravar áudio. Tente pelo Chrome ou Safari atualizado."); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const preferred = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(type => MediaRecorder.isTypeSupported(type));
    mediaRecorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
    recordingChunks = []; recordingStartedAt = Date.now();
    mediaRecorder.ondataavailable = event => { if (event.data.size) recordingChunks.push(event.data); };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach(track => track.stop());
      button.textContent = "🎙 Gravar áudio"; button.classList.remove("recording");
      const type = mediaRecorder.mimeType || "audio/webm";
      const ext = type.includes("mp4") ? "m4a" : "webm";
      const blob = new Blob(recordingChunks, { type });
      if (blob.size) await uploadAndSendMedia(new File([blob], `mensagem-de-voz.${ext}`, { type }), "audio");
      recordingChunks = []; mediaRecorder = null;
    };
    mediaRecorder.start(); button.textContent = "■ Parar gravação"; button.classList.add("recording");
    setSendStatus("Gravando… toque em parar quando terminar.", "info");
  } catch (error) { alert("Não foi possível acessar o microfone. Verifique a permissão do navegador."); }
});
function sendSpecialNote(type) {
  const title = window.prompt(type === "letter" ? "Título da carta:" : "Nome desta lembrança:", type === "letter" ? "Para você, com carinho" : "Um momento especial");
  if (title === null) return;
  const text = window.prompt(type === "letter" ? "Escreva sua carta:" : "Conte essa lembrança:");
  if (text === null || !text.trim()) return;
  if (text.length > 4000 || title.length > 100) { alert("Use até 100 caracteres no título e 4.000 no texto."); return; }
  addDoc(collection(db, "messages"), { type, title: title.trim(), text: text.trim(), uid: auth.currentUser.uid, senderEmail: auth.currentUser.email || "", senderName: displayName(auth.currentUser.uid), createdAt: serverTimestamp() })
    .then(() => setSendStatus(type === "letter" ? "Carta enviada com carinho." : "Lembrança guardada na conversa.", "success"))
    .catch(() => setSendStatus("Não foi possível salvar. Confira as permissões do Firestore.", "error"));
}
$("sendLetter")?.addEventListener("click", () => sendSpecialNote("letter"));
$("saveMemory")?.addEventListener("click", () => sendSpecialNote("memory"));

$("messageForm").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("messageInput");
  const text = input.value.trim();
  if (!text || !auth?.currentUser) return;
  if (!navigator.onLine) {
    setSendStatus("Sem internet. Sua mensagem continua aqui; tente novamente quando a conexão voltar.", "warning");
    return;
  }
  const button = $("messageForm").querySelector('button[type="submit"]');
  button.disabled = true;
  setSendStatus("Enviando mensagem…", "info");
  try {
    const messageData = {
      text, uid: auth.currentUser.uid, senderEmail: auth.currentUser.email || "",
      senderName: displayName(auth.currentUser.uid), createdAt: serverTimestamp()
    };
    if (replyTarget) messageData.replyTo = { id: replyTarget.id, sender: replyTarget.sender, text: replyTarget.text };
    const messageRef = await addDoc(collection(db, "messages"), messageData);
    replyTarget = null;
    showReplyPreview();
    input.value = "";
    saveDraft(auth.currentUser, "");
    updateDraftCounter();
    input.style.height = "auto";
    setSendStatus("Mensagem enviada.", "success");
    try {
      const idToken = await auth.currentUser.getIdToken();
      const notificationResponse = await fetch("https://entre-nos-notificacoes.filemonsk8.workers.dev/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken, messageId: messageRef.id })
      });
      if (!notificationResponse.ok) {
        const notificationError = await notificationResponse.json().catch(() => ({}));
        console.warn("Mensagem enviada, mas a notificação não foi enviada:", notificationError.error || notificationResponse.status);
        setSendStatus("Mensagem enviada. A notificação não pôde ser confirmada.", "warning");
      }
    } catch (notificationError) {
      console.warn("Mensagem enviada, mas não foi possível conectar ao serviço de notificações.", notificationError);
      setSendStatus("Mensagem enviada. Não foi possível confirmar a notificação.", "warning");
    }
  } catch (error) {
    console.warn("Falha ao enviar mensagem:", error);
    setSendStatus("Não foi possível enviar. O texto foi mantido para você tentar novamente.", "error");
  } finally {
    button.disabled = false;
  }
});

function draftKey(user) { return "entre-nos-draft-" + user.uid; }
function setDraftStatus(message, state = "saved") {
  const status = $("draftStatus");
  if (!status) return;
  status.textContent = message;
  status.dataset.state = state;
}
function saveDraft(user, value) {
  if (!user) return false;
  try {
    localStorage.setItem(draftKey(user), value);
    setDraftStatus(value ? "Rascunho salvo neste aparelho" : "Nenhum rascunho pendente", "saved");
    return true;
  } catch {
    setDraftStatus("Não foi possível salvar o rascunho neste aparelho", "error");
    return false;
  }
}
function restoreDraft(user) {
  const input = $("messageInput");
  try { input.value = localStorage.getItem(draftKey(user)) || ""; } catch { input.value = ""; }
  setDraftStatus(input.value ? "Rascunho recuperado neste aparelho" : "Rascunhos são salvos automaticamente neste aparelho", "saved");
  updateDraftCounter();
  resizeComposer();
}
function updateDraftCounter() {
  const counter = $("draftCounter"), input = $("messageInput"), clear = $("clearDraft");
  if (counter && input) counter.textContent = input.value.length.toLocaleString("pt-BR") + "/4000";
  if (clear && input) clear.classList.toggle("hidden", !input.value.length);
}
function resizeComposer() {
  const input = $("messageInput");
  if (!input) return;
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 150) + "px";
}
$("messageInput")?.addEventListener("input", () => {
  if (auth?.currentUser) saveDraft(auth.currentUser, $("messageInput").value);
  updateDraftCounter();
  resizeComposer();
});
$("clearDraft")?.addEventListener("click", () => {
  const user = auth?.currentUser, input = $("messageInput");
  if (!user || !input) return;
  if (input.value && !window.confirm("Limpar o texto que ainda não foi enviado?")) return;
  input.value = "";
  saveDraft(user, "");
  updateDraftCounter();
  resizeComposer();
  input.focus();
});
window.addEventListener("pagehide", () => {
  const user = auth?.currentUser, input = $("messageInput");
  if (user && input && input.value) {
    try { localStorage.setItem(draftKey(user), input.value); } catch {}
  }
});
$("messageInput")?.addEventListener("keydown", event => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    $("messageForm").requestSubmit();
  }
});

function friendlyError(error) {
  const map = {
    "auth/invalid-credential":"E-mail ou senha incorretos.",
    "auth/user-disabled":"Este acesso está desativado.",
    "auth/email-already-in-use":"Este e-mail já possui uma conta. Tente entrar.",
    "auth/weak-password":"A senha precisa ter pelo menos 6 caracteres.",
    "auth/invalid-email":"Digite um e-mail válido.",
    "auth/too-many-requests":"Muitas tentativas. Aguarde um pouco e tente novamente.",
    "auth/network-request-failed":"Falha de conexão. Verifique a internet."
  };
  return map[error.code] || "Não foi possível entrar. Confira os dados e tente novamente.";
}