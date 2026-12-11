'use strict';
const trim = s => String(s || '').replace(/\/+$/, '');




const STAT = trim(process.env.PUBLIC_ORIGIN || '');

const HUB = trim(process.env.PUBLIC_ORIGIN_BLOG || process.env.PUBLIC_ORIGIN_LOGIN || '');

const BLOG = HUB || STAT;


const SELF_HUB = !!HUB && HUB === STAT;


const LOGIN_LOCAL = !HUB || SELF_HUB;

module.exports = { STAT, BLOG, HUB, LOGIN_LOCAL };
