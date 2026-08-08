// ============ 卡牌对战（PvP）战斗逻辑 — JS 移植版 ============
// 与 GameLogic.cpp 保持一致。%Y=房主（p方），%O=另一方。
// 日志通过 out.write(...) 输出，由调用方收集成文本。
var PvPGame = (function () {
  'use strict';

  var BUFF_RAGE = 1;
  var BUFF_SHATTER = 2;
  var BUFF_CLASH = 3;
  var BUFF_PERFECT = 4;

  function Fighter(h, a, d, c, ca, cd, ce, cs) {
    this.health = h;
    this.atk = a;
    this.def = d;
    this.defCount = c;
    this.cardAtk = ca;
    this.cardDef = cd;
    this.cardEnhance = ce;
    this.cardSteal = cs;
    this.buffList = [];
  }

  Fighter.prototype.setAttribute = function (h, a, d, c, ca, cd, ce, cs) {
    this.setHealth(h);
    this.setAtk(a);
    this.setDef(d);
    this.setDefCount(c);
    this.setCardAtk(ca);
    this.setCardDef(cd);
    this.setCardEnhance(ce);
    this.setCardSteal(cs);
  };

  Fighter.prototype.getHealth = function () { return this.health; };
  Fighter.prototype.getAtk = function () { return this.atk; };
  Fighter.prototype.getDef = function () { return this.def; };
  Fighter.prototype.getDefCount = function () { return this.defCount; };
  Fighter.prototype.getCardAtk = function () { return this.cardAtk; };
  Fighter.prototype.getCardDef = function () { return this.cardDef; };
  Fighter.prototype.getCardEnhance = function () { return this.cardEnhance; };
  Fighter.prototype.getCardSteal = function () { return this.cardSteal; };

  Fighter.prototype.setHealth = function (h) { this.health = h < 0 ? 0 : h; };
  Fighter.prototype.setAtk = function (a) { this.atk = a < 0 ? 0 : a; };
  Fighter.prototype.setDef = function (d) { this.def = d < 0 ? 0 : d; };
  Fighter.prototype.setDefCount = function (c) { this.defCount = c < 0 ? 0 : c; };
  Fighter.prototype.setCardAtk = function (n) { this.cardAtk = n < 0 ? 0 : n; };
  Fighter.prototype.setCardDef = function (n) { this.cardDef = n < 0 ? 0 : n; };
  Fighter.prototype.setCardEnhance = function (n) { this.cardEnhance = n < 0 ? 0 : n; };
  Fighter.prototype.setCardSteal = function (n) { this.cardSteal = n < 0 ? 0 : n; };

  Fighter.prototype.addBuff = function (type, duration) {
    if (duration === undefined) duration = 2;
    this.buffList.push({ type: type, remainRound: duration, isNewBuff: true, usedConsume: false });
  };

  Fighter.prototype.updateBuffTurn = function (out, role) {
    var newList = [];
    for (var i = 0; i < this.buffList.length; i++) {
      var bf = this.buffList[i];
      if (bf.isNewBuff) {
        bf.isNewBuff = false;
        newList.push(bf);
        continue;
      }
      bf.remainRound--;
      bf.isNewBuff = false;
      if (bf.remainRound <= 0) {
        if (!bf.usedConsume) {
          out.write(role + '的「' + buffName(bf.type) + '」效果结束，已消失\n');
        }
      } else {
        newList.push(bf);
      }
    }
    this.buffList = newList;
  };

  Fighter.prototype.getBuffCount = function () { return this.buffList.length; };
  Fighter.prototype.getAllBuff = function () { return this.buffList.slice(); };
  Fighter.prototype.clearAllBuff = function () { this.buffList = []; };

  Fighter.prototype.removeBuff = function (type) {
    for (var i = 0; i < this.buffList.length; i++) {
      if (this.buffList[i].type === type) this.buffList[i].usedConsume = true;
    }
    this.buffList = this.buffList.filter(function (b) { return b.type !== type; });
  };

  Fighter.prototype.takeDamage = function (dam) {
    this.health -= dam;
    if (this.health < 0) this.health = 0;
  };

  Fighter.prototype.addDefCount = function () { this.defCount++; };

  function buffName(type) {
    switch (type) {
      case BUFF_RAGE: return '暴怒一击';
      case BUFF_SHATTER: return '破甲突袭';
      case BUFF_CLASH: return '迎头痛击';
      case BUFF_PERFECT: return '完美防御';
      default: return '未知buff';
    }
  }

  // 回合前结算buff效果（攻击性buff只在真正攻击时提示）
  function buffEffect(unit, out, role) {
    var flag = { addDmg: 0, ignoreDef: false, counterAtk: false, perfectDef: false, rageBoost: false };
    var bufs = unit.getAllBuff();
    for (var i = 0; i < bufs.length; i++) {
      var bf = bufs[i];
      if (bf.isNewBuff) continue;
      if (bf.type === BUFF_RAGE) {
        flag.addDmg += 7;
        flag.rageBoost = true;
      } else if (bf.type === BUFF_SHATTER) {
        flag.ignoreDef = true;
      } else if (bf.type === BUFF_CLASH) {
        flag.counterAtk = true;
        flag.addDmg += 3;
      } else if (bf.type === BUFF_PERFECT) {
        flag.perfectDef = true;
        out.write(role + '的「' + buffName(BUFF_PERFECT) + '」生效，可完全反弹伤害！\n');
      }
    }
    return flag;
  }

  // 双方行动结算：p 与 b 本回合的行动 pAct / bAct
  function roundAction(p, b, pAct, bAct, out) {
    var pBuff = buffEffect(p, out, '%Y');
    var bBuff = buffEffect(b, out, '%O');

    var pUsedBuffs = {};
    var bUsedBuffs = {};
    function mark(map, t) { map[t] = true; }
    function used(map, t) { return !!map[t]; }

    var playerStealFlag = false;
    var bossStealFlag = false;

    var pAtk = p.getAtk();
    var pDef = p.getDef();
    var bAtk = b.getAtk();
    var bDef = b.getDef();
    bAtk += bBuff.addDmg;
    pAtk += pBuff.addDmg;
    var bAttackHandled = false;

    // ========== 1. 玩家行动结算 ==========
    switch (pAct) {
      case 1: {
        var hasShatter = pBuff.ignoreDef;
        var isClash = (bAct === 1 && (pBuff.counterAtk || bBuff.counterAtk));
        if (hasShatter) {
          p.removeBuff(BUFF_SHATTER);
          mark(pUsedBuffs, BUFF_SHATTER);
        }
        if (pBuff.rageBoost) out.write('%Y的「暴怒一击」生效，攻击力提升！\n');
        if (hasShatter) out.write('%Y的「破甲突袭」生效，无视%O的防御！\n');
        if (isClash) {
          bAttackHandled = true;
          var playerHasClash = pBuff.counterAtk;
          var bossHasClash = bBuff.counterAtk;
          if (playerHasClash && bossHasClash) {
            out.write('双方同时发起攻击，彼此的「迎头痛击」针锋相对，触发角力！\n');
          } else if (playerHasClash) {
            out.write('双方同时发起攻击，%Y的「迎头痛击」触发角力！\n');
          } else {
            out.write('双方同时发起攻击，%O的「迎头痛击」触发角力！\n');
          }
          if (pAtk > bAtk) {
            var extra = Math.floor(bAtk / 2);
            b.takeDamage(pAtk + extra);
            p.takeDamage(bAtk);
            out.write('%Y的攻击对%O造成 ' + pAtk + ' 点伤害！\n');
            out.write('%O攻击力较低，角力失败，额外受到 ' + extra + ' 点伤害！\n');
            out.write('%Y受到%O的攻击伤害 ' + bAtk + ' 点！\n');
          } else {
            var extra2 = Math.floor(pAtk / 2);
            b.takeDamage(pAtk);
            p.takeDamage(extra2 + bAtk);
            out.write('%Y的攻击对%O造成 ' + pAtk + ' 点伤害！\n');
            out.write('%Y攻击力较低，角力失败，额外受到 ' + extra2 + ' 点伤害！\n');
            out.write('%Y受到%O的攻击伤害 ' + bAtk + ' 点！\n');
          }
        } else if (bAct === 2 && !hasShatter) {
          if (bBuff.perfectDef || b.getDefCount() >= 1) {
            p.takeDamage(pAtk);
            out.write('%O成功防御，完全反弹了%Y的攻击！\n');
            out.write('%Y受到反伤 ' + pAtk + ' 点！\n');
            b.setDefCount(0);
          } else {
            var damage = pAtk - b.getDef();
            if (damage < 1) damage = 0;
            b.takeDamage(damage);
            b.addDefCount();
            out.write('%Y发起攻击，造成 ' + damage + ' 点伤害！\n');
          }
        } else {
          b.takeDamage(pAtk);
          out.write('%Y发起攻击，造成 ' + pAtk + ' 点伤害！\n');
        }
        p.setCardAtk(p.getCardAtk() - 1);
        p.removeBuff(BUFF_RAGE);
        p.removeBuff(BUFF_CLASH);
        mark(pUsedBuffs, BUFF_RAGE);
        mark(pUsedBuffs, BUFF_CLASH);
        break;
      }
      case 2:
        out.write('%Y使用了防御，架起护盾\n');
        p.setCardDef(p.getCardDef() - 1);
        break;
      case 3:
        out.write('%Y使用了强化卡\n');
        p.setCardEnhance(p.getCardEnhance() - 1);
        break;
      case 4:
        out.write('%Y使用了偷取卡，伺机夺取%O的buff\n');
        playerStealFlag = true;
        p.setCardSteal(p.getCardSteal() - 1);
        break;
      default:
        out.write('%Y跳过了本回合行动\n');
        break;
    }

    // ========== 2. 对手行动结算 ==========
    switch (bAct) {
      case 1: {
        b.setCardAtk(b.getCardAtk() - 1);
        if (bAttackHandled) {
          if (bBuff.rageBoost) out.write('%O的「暴怒一击」生效，攻击力提升！\n');
          b.removeBuff(BUFF_RAGE);
          b.removeBuff(BUFF_CLASH);
          mark(bUsedBuffs, BUFF_RAGE);
          mark(bUsedBuffs, BUFF_CLASH);
          break;
        }
        out.write('%O发起攻击！\n');
        if (bBuff.rageBoost) out.write('%O的「暴怒一击」生效，攻击力提升！\n');
        var damage = bAtk;
        var hasShatterB = bBuff.ignoreDef;
        if (hasShatterB) {
          out.write('%O的「破甲突袭」生效，无视%Y的防御！\n');
          damage = bAtk;
          b.removeBuff(BUFF_SHATTER);
          mark(bUsedBuffs, BUFF_SHATTER);
        }
        if (pAct === 2 && !hasShatterB) {
          if (pBuff.perfectDef || p.getDefCount() >= 1) {
            out.write('%Y的完美防御完全反弹了%O的攻击！\n');
            out.write('%O受到 ' + bAtk + ' 点反弹伤害！\n');
            b.takeDamage(bAtk);
            p.setDefCount(0);
            break;
          }
          damage = bAtk - pDef;
          if (damage < 1) damage = 0;
          p.addDefCount();
        }
        p.takeDamage(damage);
        out.write('%Y受到 ' + damage + ' 点伤害！\n');
        b.removeBuff(BUFF_RAGE);
        b.removeBuff(BUFF_CLASH);
        mark(bUsedBuffs, BUFF_RAGE);
        mark(bUsedBuffs, BUFF_CLASH);
        break;
      }
      case 2:
        out.write('%O使用了防御\n');
        b.setCardDef(b.getCardDef() - 1);
        break;
      case 3:
        out.write('%O使用了强化卡\n');
        b.setCardEnhance(b.getCardEnhance() - 1);
        break;
      case 4:
        out.write('%O使用了偷取卡，伺机夺取%Y的buff\n');
        bossStealFlag = true;
        b.setCardSteal(b.getCardSteal() - 1);
        break;
    }

    // ========== 偷取结算（双方行动结束后） ==========
    if (playerStealFlag || bossStealFlag) {
      var realPBuffs = p.getAllBuff();
      var realBBuffs = b.getAllBuff();
      var validPlayerBuff = [];
      var validBossBuff = [];
      for (var i = 0; i < realPBuffs.length; i++) {
        var bf = realPBuffs[i];
        if (used(pUsedBuffs, bf.type)) continue;
        if (bf.type === BUFF_PERFECT && !bf.isNewBuff) continue;
        validPlayerBuff.push(bf);
      }
      for (var j = 0; j < realBBuffs.length; j++) {
        var bf2 = realBBuffs[j];
        if (used(bUsedBuffs, bf2.type)) continue;
        if (bf2.type === BUFF_PERFECT && !bf2.isNewBuff) continue;
        validBossBuff.push(bf2);
      }
      var pStealCnt = validBossBuff.length;
      var bStealCnt = validPlayerBuff.length;

      if (playerStealFlag && !bossStealFlag) {
        b.clearAllBuff();
        for (var k = 0; k < validBossBuff.length; k++) p.addBuff(validBossBuff[k].type, validBossBuff[k].remainRound);
        out.write('回合结束，%Y成功偷取%O全部 ' + pStealCnt + ' 个buff！\n');
      } else if (bossStealFlag && !playerStealFlag) {
        p.clearAllBuff();
        for (var m = 0; m < validPlayerBuff.length; m++) b.addBuff(validPlayerBuff[m].type, validPlayerBuff[m].remainRound);
        out.write('回合结束，%O偷取了%Y的全部 ' + bStealCnt + ' 个buff！\n');
      } else if (playerStealFlag && bossStealFlag) {
        p.clearAllBuff();
        b.clearAllBuff();
        for (var x = 0; x < validBossBuff.length; x++) p.addBuff(validBossBuff[x].type, validBossBuff[x].remainRound);
        for (var y = 0; y < validPlayerBuff.length; y++) b.addBuff(validPlayerBuff[y].type, validPlayerBuff[y].remainRound);
        out.write('双方同时偷取，互换buff！\n');
      }
    }
  }

  // 日志中 %Y=p方（房主），%O=另一方。pIsYou=true 房主视角，false 客户端视角。
  function renderNarrative(raw, pIsYou) {
    var youWord = pIsYou ? '你' : '对手';
    var oppWord = pIsYou ? '对手' : '你';
    var s = '';
    for (var i = 0; i < raw.length; i++) {
      if (raw[i] === '%' && i + 1 < raw.length) {
        if (raw[i + 1] === 'Y') { s += youWord; i++; continue; }
        if (raw[i + 1] === 'O') { s += oppWord; i++; continue; }
      }
      s += raw[i];
    }
    return s;
  }

  function getRoundAtk(f) {
    var add = 0;
    var bufs = f.getAllBuff();
    for (var i = 0; i < bufs.length; i++) {
      if (bufs[i].isNewBuff) continue;
      if (bufs[i].type === BUFF_RAGE) add += 7;
      else if (bufs[i].type === BUFF_CLASH) add += 3;
    }
    return f.getAtk() + add;
  }

  function willPerfectReflect(f) {
    if (f.getDefCount() >= 1) return true;
    var bufs = f.getAllBuff();
    for (var i = 0; i < bufs.length; i++) {
      if (bufs[i].type === BUFF_PERFECT) return true;
    }
    return false;
  }

  // 第5回合开始每两回合补牌（已完成回合数 5,7,9,11...）
  function isRewardRound(completedRound) {
    return completedRound >= 5 && completedRound % 2 === 1;
  }

  // 补牌选择：1攻击 2防御 3强化(积累) 4偷取(积累)；强化/偷取两次合成一张
  function applyRewardCard(f, pick, state, out) {
    switch (pick) {
      case 1:
        f.setCardAtk(f.getCardAtk() + 1);
        out.write('获得1张攻击卡！\n');
        break;
      case 2:
        f.setCardDef(f.getCardDef() + 1);
        out.write('获得1张防御卡！\n');
        break;
      case 3:
        state.halfEnhance += 0.5;
        if (state.halfEnhance >= 1.0) {
          f.setCardEnhance(f.getCardEnhance() + 1);
          state.halfEnhance = 0.0;
          out.write('积累完成，获得1张强化卡！\n');
        } else {
          out.write('已积累 1/2 强化卡，再选一次强化卡即可合成！\n');
        }
        break;
      case 4:
        state.halfSteal += 0.5;
        if (state.halfSteal >= 1.0) {
          f.setCardSteal(f.getCardSteal() + 1);
          state.halfSteal = 0.0;
          out.write('积累完成，获得1张偷取卡！\n');
        } else {
          out.write('已积累 1/2 偷取卡，再选一次偷取卡即可合成！\n');
        }
        break;
    }
  }

  // 序列化：HP,ATK,DEF,DC,CA,CD,CE,CS;type:remain,type:remain,...
  function serializeFighter(f) {
    var s = [f.getHealth(), f.getAtk(), f.getDef(), f.getDefCount(),
      f.getCardAtk(), f.getCardDef(), f.getCardEnhance(), f.getCardSteal()].join(',');
    var bufs = f.getAllBuff();
    if (bufs.length > 0) {
      var arr = [];
      for (var i = 0; i < bufs.length; i++) {
        arr.push(bufs[i].type + ':' + bufs[i].remainRound);
      }
      s += ';' + arr.join(',');
    }
    return s;
  }

  function parseFighter(text, f) {
    var pos = text.indexOf(';');
    var stats = pos === -1 ? text : text.substr(0, pos);
    var buffs = pos === -1 ? '' : text.substr(pos + 1);

    var vals = stats.split(',');
    if (vals.length !== 8) return false;
    var ints = vals.map(function (v) { var n = parseInt(v, 10); return isNaN(n) ? 0 : n; });
    f.setAttribute(ints[0], ints[1], ints[2], ints[3], ints[4], ints[5], ints[6], ints[7]);
    f.clearAllBuff();

    if (buffs.length > 0) {
      var items = buffs.split(',');
      for (var i = 0; i < items.length; i++) {
        var ci = items[i].indexOf(':');
        if (ci < 0) continue;
        var t = parseInt(items[i].substr(0, ci), 10);
        var remain = parseInt(items[i].substr(ci + 1), 10);
        if (isNaN(t)) t = 0;
        if (isNaN(remain)) remain = 0;
        if (t >= 1 && remain > 0) f.addBuff(t, remain);
      }
    }
    return true;
  }

  return {
    Fighter: Fighter,
    BUFF_RAGE: BUFF_RAGE,
    BUFF_SHATTER: BUFF_SHATTER,
    BUFF_CLASH: BUFF_CLASH,
    BUFF_PERFECT: BUFF_PERFECT,
    buffName: buffName,
    buffEffect: buffEffect,
    roundAction: roundAction,
    renderNarrative: renderNarrative,
    getRoundAtk: getRoundAtk,
    willPerfectReflect: willPerfectReflect,
    isRewardRound: isRewardRound,
    applyRewardCard: applyRewardCard,
    serializeFighter: serializeFighter,
    parseFighter: parseFighter
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PvPGame;
}
