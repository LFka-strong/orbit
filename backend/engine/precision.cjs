'use strict';

function decimals(x) {
  const [base, exponent='0'] = String(x).split('e');
  return Math.max(0, (base.split('.')[1] || '').length - Number(exponent));
}

module.exports={decimals};
