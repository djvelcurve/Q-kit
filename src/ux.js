/* ---- ux.js ---- */
/* Intent-driven action helper and encrypted Q-Mail feedback. No telemetry. */
(function(K){
  'use strict';
  var active=new WeakSet(), reportSessions=new Map();
  var words={
    en:['Report a bug','What happened? Include steps to reproduce and what you expected.','Review this encrypted Q-Mail. Qortal may ask you to confirm a fee.','Send Q-Mail','Sending report…','Report submitted to Qortal. Delivery is not verified.','Submission status unknown. Sending is paused here. Check Q-Mail for the previous report.','Review report','Open this app in Qortal to send a report.','Report not sent. Your draft is retained.','Cancel','Describe the problem.','The published app name is not available. Your draft is retained; reopen the published app in Qortal.','Keep draft'],
    de:['Fehler melden','Was ist passiert? Beschreibe die Schritte und was du erwartet hast.','Prüfe diese verschlüsselte Q-Mail. Qortal kann eine Gebührenbestätigung anzeigen.','Q-Mail senden','Fehlerbericht wird gesendet…','Bericht an Qortal übermittelt. Zustellung nicht bestätigt.','Sendestatus unklar. Der Versand ist hier pausiert. Prüfe in Q-Mail, ob der vorige Bericht angezeigt wird.','Bericht prüfen','Öffne diese App in Qortal, um einen Bericht zu senden.','Bericht nicht gesendet. Dein Entwurf bleibt erhalten.','Abbrechen','Beschreibe das Problem.','Der veröffentlichte App-Name ist nicht verfügbar. Dein Entwurf bleibt erhalten; öffne die veröffentlichte App erneut in Qortal.','Entwurf behalten'],
    es:['Informar de un error','¿Qué ocurrió? Describe los pasos y el resultado esperado.','Revisa este Q-Mail cifrado. Qortal puede pedir confirmar una comisión.','Enviar Q-Mail','Enviando informe…','Informe enviado a Qortal. Entrega no verificada.','Estado de envío desconocido. El envío está en pausa aquí. Revisa Q-Mail para comprobar el informe anterior.','Revisar informe','Abre esta aplicación en Qortal para enviar un informe.','Informe no enviado. Se conserva el borrador.','Cancelar','Describe el problema.','No está disponible el nombre publicado de la aplicación. Se conserva el borrador; vuelve a abrir la aplicación publicada en Qortal.','Conservar borrador']
  };
  function lang(){return words[String((K.i18n&&K.i18n.lang)||(typeof document!=='undefined'&&document.documentElement.lang)||'en').split(/[-_]/)[0]]||words.en;}
  function clean(v,n){return String(v==null?'':v).trim().slice(0,n);}
  function reportDraft(opts,message){
    opts=opts||{};
    // Host-injected publication name, never the active user's name or an old developer.
    // sendMail resolves its CURRENT owner and public key on every send.
    var ctx=K.bridge.ctx(),service=String(ctx.service||'').toUpperCase();
    var to=typeof ctx.name==='string'?ctx.name.trim():'';
    if(!to||(service&&service!=='APP'&&service!=='WEBSITE'))throw K.error('NO_APP_NAME','Published app name unavailable');
    var app=clean(opts.app||K.config.app,80)||'Q-App';
    var version=clean(opts.version||K.config.appVersion,40)||'unknown';
    var text=clean(message,4000);
    if(!text)throw K.error('INVALID','Empty bug report');
    return {to:to,subject:('[Bug] '+app+' '+version).slice(0,200),text:'App: '+app+'\nPublished name: '+to+'\nVersion: '+version+'\nQKit: '+K.version+'\nMode: '+clean(K.bridge.mode,20)+'\n\n'+text};
  }
  /* Single-flight action. A verifier must return true to report confirmed.
     Caller must reconcile an uncertain outcome rather than rerun a paid write. */
  async function action(button,opts){
    if(!button||button.disabled||active.has(button))return {state:'busy'};
    opts=opts||{};active.add(button);
    var old=button.textContent,state='working';
    function phase(s){state=s;button.setAttribute('data-qk-state',s);if(opts.labels&&opts.labels[s])button.textContent=opts.labels[s];if(opts.onState)opts.onState(s);}
    button.disabled=true;button.setAttribute('aria-busy','true');
    try{
      phase('working');
      var value=await opts.run(phase);
      if(opts.verify){
        phase('submitted');
        if(await opts.verify(value)!==true){phase('uncertain');return {state:state,value:value};}
        phase('confirmed');
      }else phase(opts.resultState||'completed');
      return {state:state,value:value};
    }catch(e){phase(e&&(e.code==='TIMEOUT'||e.code==='UNCERTAIN')?'uncertain':'failed');throw e;}
    finally{active.delete(button);button.disabled=false;button.removeAttribute('aria-busy');button.textContent=opts.labels&&opts.labels[state]||old;}
  }
  /* Share the draft/lock across button mounts for this publication in this page.
     No report text or lock is persisted to storage across reloads. */
  function reportSession(){
    var ctx=K.bridge.ctx(),name=typeof ctx.name==='string'?ctx.name.trim():'';
    var key=name?String(ctx.service||'').toUpperCase()+':'+name.toLowerCase():'';
    var session=key&&reportSessions.get(key);
    if(!session){
      session={draft:'',uncertain:false,running:false};
      if(key)reportSessions.set(key,session);
    }
    return session;
  }
  function bindReport(button,opts){
    opts=opts||{};if(!button||typeof button.addEventListener!=='function')throw K.error('INVALID','Report button required');
    var session=reportSession(),w=lang();
    function label(){
      button.textContent=session.uncertain?w[7]:(opts.label||w[0]);
      if(session.uncertain)button.setAttribute('data-qk-state','uncertain');
    }
    label();
    async function click(){
      if(session.running)return;session.running=true;button.disabled=true;button.setAttribute('aria-busy','true');
      var sendStarted=false;
      try{
        if(K.bridge.mode!=='hub'){K.ui.toast(w[8],{type:'err'});return;}
        if(session.uncertain){
          // Without a verified result, reviewing the draft must never enqueue another paid write.
          var saved=await K.ui.prompt(w[6],session.draft,{multiline:true,maxLength:4000,okLabel:w[13],cancelLabel:w[10]});
          if(saved!=null)session.draft=saved;
          return;
        }
        var value=await K.ui.prompt(w[1],session.draft,{multiline:true,maxLength:4000,okLabel:w[7],cancelLabel:w[10]});
        if(value==null)return;session.draft=value;
        if(!session.draft.trim()){K.ui.toast(w[11],{type:'err'});return;}
        var report=reportDraft(opts,session.draft);
        if(!await K.ui.confirm(w[2]+'\n\nTo: '+report.to+'\nSubject: '+report.subject+'\n\n'+report.text,{okLabel:w[3],cancelLabel:w[10]}))return;
        button.textContent=w[4];button.setAttribute('data-qk-state','working');
        if(!K.identity.me)await K.identity.connect();
        K.identity.requireName();
        sendStarted=true;
        var result=await K.social.sendMail(report);
        if(result==null)throw K.error('NO_ACK','No Q-Mail publish acknowledgement');
        if(result===false||result.success===false||result.error)throw K.error('ERROR','Q-Mail publish was not accepted');
        session.draft='';button.setAttribute('data-qk-state','submitted');K.ui.toast(w[5],{type:'ok'});
      }catch(e){
        if(sendStarted&&e&&(e.code==='TIMEOUT'||e.code==='NO_ACK'))session.uncertain=true;
        button.setAttribute('data-qk-state',session.uncertain?'uncertain':'failed');
        K.ui.toast(session.uncertain?w[6]:e&&e.code==='NO_APP_NAME'?w[12]:w[9],{type:'err'});
      }
      finally{session.running=false;button.disabled=false;button.removeAttribute('aria-busy');label();}
    }
    button.addEventListener('click',click);
    return function(){button.removeEventListener('click',click);};
  }
  /* One listener for every [data-qk-report] element, present now or rendered later. For apps that redraw their
     footer or help page with innerHTML. opts as in bindReport; opts.init is passed to QKit.ready if the app has not
     started the kit itself. Returns a function that removes the listener. */
  function autoReport(opts){
    opts=opts||{};var proxy=null;
    async function onClick(ev){
      var el=ev.target&&ev.target.closest&&ev.target.closest('[data-qk-report]');
      if(!el)return;
      ev.preventDefault();
      if(K.bridge.mode==='unknown')try{await K.ready(opts.init);}catch(e){/* bindReport explains */}
      if(!proxy){proxy=document.createElement('button');bindReport(proxy,opts);}
      proxy.click();
    }
    document.addEventListener('click',onClick);
    return function(){document.removeEventListener('click',onClick);};
  }
  function reportLabel(){return lang()[0];}
  K.ux={action:action,reportDraft:reportDraft,bindReport:bindReport,autoReport:autoReport,reportLabel:reportLabel};
})(QKit);
