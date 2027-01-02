// Russian source strings double as the default dictionary. Keep account data
// and API values in their original form, including when switching languages.
const I18n=globalThis.I18n=(()=>{
 const key='peak_language';
 const languages={ru:{name:'Русский',locale:'ru-RU'},en:{name:'English',locale:'en-US'}};
 let saved;
 try{saved=localStorage.getItem(key)}
 catch(error){console.warn('Language storage unavailable',error)}
 const choice=globalThis.history?.state?.peakLanguage??saved;
 const lang=Object.hasOwn(languages,choice)?choice:'ru';
 const locale=languages[lang].locale;
 const dictionary=translations[lang]??{};
 function text(key,values){
  const pattern=Object.hasOwn(dictionary,key)?dictionary[key]:key;
  return values==null?pattern:pattern.replace(/\{(\w+)\}/g,(token,name)=>Object.hasOwn(values,name)?values[name]:token);
 }
 // The caller has already selected UTC or Moscow time. Format the calendar
 // fields without converting them to the device's time zone a second time.
 function date(iso,yearDigits=4){
  const y=iso.slice(4-yearDigits,4),m=iso.slice(5,7),d=iso.slice(8,10);
  return lang==='en'?m+'/'+d+(y?'/'+y:''):d+'.'+m+(y?'.'+y:'');
 }
 function change(next,view){
  if(next===lang||!Object.hasOwn(languages,next))return;
  const state={...history.state,peakLocaleView:view};
  try{localStorage.setItem(key,next);delete state.peakLanguage}
  catch(error){
   console.warn('Using tab-only language preference',error);
   state.peakLanguage=next;
  }
  // Reload all chart, canvas and menu labels together. Restore this section
  // once, including for server profiles that normally start on the overview.
  history.replaceState(state,'');
  location.reload();
 }
 return {lang,locale,languages,text,date,change};
})();
const tr=globalThis.tr=I18n.text;
