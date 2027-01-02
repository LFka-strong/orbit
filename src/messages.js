// The engine, saved guest accounts and server snapshots share Russian text.
// Translate only at display time. Never rewrite a trade, note or certificate.
function messageText(text){
 if(typeof text!=='string'||!text)return text;

 // The server emits $1234.56 or $-1234.56. Guest messages can already
 // contain separators and signs from the locale used when the trade closed.
 function money(value){
  const m=/^([+−-]?)\$(-?)([\d.,\s]+)$/.exec(value);
  if(!m)return value;
  const raw=m[3].replace(/\s/g,''),fraction=raw.match(/[.,](\d{2})$/)?.[1];
  const whole=(fraction?raw.slice(0,-3):raw).replace(/,/g,'');
  if(!/^\d+$/.test(whole))return value;
  const amount=Number(whole+'.'+(fraction||'0'));
  const sign=(m[2]||m[1]==='-')?'−':m[1];
  return sign+'$'+amount.toLocaleString(I18n.locale,{minimumFractionDigits:fraction?2:0,maximumFractionDigits:2});
 }
 // These two events persist formatted amounts. Relocalize them even when
 // returning to Russian after opening the guest account in another language.
 let m;
 if(m=/^(Ликвидация|Стоп-лосс|Тейк-профит): (\w+) (лонг|шорт), (.+)$/.exec(text))
  return tr('{reason}: {coin} {side}, {amount}',{reason:tr(m[1]),coin:m[2],side:tr(m[3]),amount:money(m[4])});
 if(m=/^Выплата (.+) зачислена на баланс$/.exec(text))
  return tr('Выплата {amount} зачислена на баланс',{amount:money(m[1])});
 if(I18n.lang==='ru')return text;
 const translated=tr(text);
 if(translated!==text||!/[а-яё]/i.test(text))return translated;

 function account(value){
  const match=/^(.+?) · (\$[\d.]+K)$/.exec(value);
  return match?tr(match[1])+' · '+match[2]:value;
 }
 function orderError(value){
  let m;
  if(m=/^Меньше минимального размера: (\S+) (\w+)$/.exec(value))
   return tr('Меньше минимального размера: {size} {coin}',{size:m[1],coin:m[2]});
  if(m=/^(Тейк-профит|Стоп-лосс) должен быть (выше|ниже) (.+)$/.exec(value))
   return tr('{level} должен быть {direction} {reference}',{level:tr(m[1]),direction:tr(m[2]),reference:tr(m[3])});
  if(m=/^(Тейк-профит|Стоп-лосс) — (.+)$/.exec(value))
   return tr('{level} — {reason}',{level:tr(m[1]),reason:tr(m[2])});
  return tr(value);
 }

 if(m=/^Счёт (.+) открыт$/.exec(text))
  return tr('Счёт {account} открыт',{account:account(m[1])});
 if(m=/^Счёт (.+) закрыт$/.exec(text))
  return tr('Счёт {account} закрыт',{account:account(m[1])});
 if(m=/^Счёт (.+) провален: (.+)$/.exec(text))
  return tr('Счёт {account} провален: {reason}',{account:account(m[1]),reason:tr(m[2])});
 if(m=/^Сработала защита: (.+)\. Торговля откроется в 00:00 UTC$/.exec(text))
  return tr('Сработала защита: {account}. Торговля откроется в 00:00 UTC',{account:account(m[1])});
 if(m=/^Лимит просадки почти достигнут: (.+)$/.exec(text))
  return tr('Лимит просадки почти достигнут: {account}',{account:account(m[1])});
 if(m=/^(.+): (Этап \d+) пройден, открыт (.+)$/.exec(text))
  return tr('{account}: {phase} пройден, открыт {next}',{account:account(m[1]),phase:tr(m[2]),next:tr(m[3])});
 if(m=/^Можно держать не больше (\d+) активных счетов$/.exec(text))
  return tr('Можно держать не больше {limit} активных счетов',{limit:m[1]});
 if(m=/^Не хватает средств на балансе: нужно (.+), есть (.+)$/.exec(text))
  return tr('Не хватает средств на балансе: нужно {cost}, есть {balance}',{cost:money(m[1]),balance:money(m[2])});
 if(m=/^(Этап сброшен\. Новый счёт|Бесплатный челлендж) (\w+) · (\$\d+)$/.exec(text))
  return tr(m[1])+' '+m[2]+' · '+money(m[3]);

 if(m=/^Заявка исполнена: (\w+) (лонг|шорт)$/.exec(text))
  return tr('Заявка исполнена: {coin} {side}',{coin:m[1],side:tr(m[2])});
 if(m=/^Заявка (\w+) отменена: (.+)$/.exec(text))
  return tr('Заявка {coin} отменена: {reason}',{coin:m[1],reason:orderError(m[2])});
 if(m=/^Плечо от 1 до (\d+)$/.exec(text))
  return tr('Плечо от 1 до {limit}',{limit:m[1]});
 if(m=/^Нет цены для закрытия (\w+)$/.exec(text))
  return tr('Нет цены для закрытия {symbol}',{symbol:m[1]});
 if(m=/^Не удалось досчитать пропущенное время: (.+)$/.exec(text))
  return tr('Не удалось досчитать пропущенное время: {error}',{error:tr(m[1])});

 if(m=/^Прибыльных дней: (\d+) из (\d+)$/.exec(text))
  return tr('Прибыльных дней: {days} из {total}',{days:m[1],total:m[2]});
 if(m=/^Лучший день больше 30 % прибыли, нужно набрать (\$\d+)$/.exec(text))
  return tr('Лучший день больше 30 % прибыли, нужно набрать {amount}',{amount:money(m[1])});
 // A rejection reason is an administrator's own text, not a translation key.
 if(m=/^Заявка на выплату отклонена\. Причина — (.+)$/s.exec(text))
  return tr('Заявка на выплату отклонена. Причина — {reason}',{reason:m[1]});
 return account(orderError(text));
}
