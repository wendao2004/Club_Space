import{E as e}from"./course-Cik3ItjR.js";import{A as t}from"./index-DtOBbpYV.js";import{n,t as r}from"./WatererBudgetLab-CMnRQ6g6.js";var i=e();function a(e){let a={a:`a`,h2:`h2`,li:`li`,p:`p`,strong:`strong`,table:`table`,tbody:`tbody`,td:`td`,th:`th`,thead:`thead`,tr:`tr`,ul:`ul`,...t(),...e.components},{Quiz:o,Warn:c}=a;return o||s(`Quiz`,!0),c||s(`Warn`,!0),(0,i.jsxs)(i.Fragment,{children:[(0,i.jsx)(a.p,{children:`让 AI 设计一个电路，几秒钟就能拿到一份像样的方案：芯片型号都是真的，电阻有阻值，续航有天数。它的问题很少出在瞎编上，而是出在漏了一个前提。这个前提多半就在前面某一课里。这一课拿一份这样的方案，逐条算一遍。`}),`
`,(0,i.jsx)(a.h2,{children:`一张核对清单`}),`
`,(0,i.jsx)(a.p,{children:`拿到一张陌生的图，不管是 AI 画的还是人画的，先问这几句：`}),`
`,(0,i.jsxs)(a.table,{children:[(0,i.jsx)(a.thead,{children:(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.th,{children:`问什么`}),(0,i.jsx)(a.th,{children:`最容易漏的`}),(0,i.jsx)(a.th,{children:`去哪里算`})]})}),(0,i.jsxs)(a.tbody,{children:[(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`电源给得出这个电压吗`}),(0,i.jsx)(a.td,{children:`压差、电池快用完时`}),(0,i.jsx)(a.td,{children:(0,i.jsx)(a.a,{href:`/learn/power/linear-regulators`,children:`线性稳压器`})})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`电流是平均的还是最大的`}),(0,i.jsx)(a.td,{children:`起动、堵转、Wi-Fi 发射那一下`}),(0,i.jsx)(a.td,{children:(0,i.jsx)(a.a,{href:`/learn/motors/dc-motor`,children:`直流电机`})})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`睡着的时候谁还在耗电`}),(0,i.jsx)(a.td,{children:`稳压器自己、上拉、指示灯`}),(0,i.jsx)(a.td,{children:(0,i.jsx)(a.a,{href:`/learn/design/design-flow`,children:`设计流程`})})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`这个参数是在什么条件下的`}),(0,i.jsx)(a.td,{children:`栅极 10 V 时的导通电阻、25°C 时的电流`}),(0,i.jsxs)(a.td,{children:[(0,i.jsx)(a.a,{href:`/learn/semiconductors/mosfet`,children:`MOSFET`}),`、`,(0,i.jsx)(a.a,{href:`/learn/schematics/datasheets`,children:`读懂数据手册`})]})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`够快吗`}),(0,i.jsx)(a.td,{children:`上拉电阻太大，边沿爬不上去`}),(0,i.jsx)(a.td,{children:(0,i.jsx)(a.a,{href:`/learn/mcu/i2c`,children:`I²C`})})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`线扛得住吗`}),(0,i.jsx)(a.td,{children:`全板一种线宽`}),(0,i.jsx)(a.td,{children:(0,i.jsx)(a.a,{href:`/learn/design/pcb-basics`,children:`PCB 基础`})})]}),(0,i.jsxs)(a.tr,{children:[(0,i.jsx)(a.td,{children:`关断的那一下呢`}),(0,i.jsx)(a.td,{children:`线圈的电流往哪走`}),(0,i.jsx)(a.td,{children:(0,i.jsx)(a.a,{href:`/learn/components/inductors`,children:`电感器`})})]})]})]}),`
`,(0,i.jsx)(o,{kicker:`先猜一猜`,question:`下面这份方案有十条结论，型号都是真的，数字都很具体。你猜几条经得起算？`,options:[`三条`,`五条`,`八条`],answer:0,explain:`只有三条。另外七条的做法都很常见，错在各漏了一个前提。往下逐条看。`,hints:[``,`再低一点。常见的做法不等于在这块板子上成立。`,`没有这么多。每一条都像那么回事，正是这类方案难审的地方。`]}),`
`,(0,i.jsx)(n,{}),`
`,(0,i.jsx)(a.h2,{children:`错在哪一类`}),`
`,(0,i.jsx)(a.p,{children:`把那七条放在一起，漏掉的东西可以归成三种：`}),`
`,(0,i.jsxs)(a.ul,{children:[`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`只看了典型值，没看最坏值。`}),` 阈值写 2–4 V，它按 2 V 用；电池写 3.7 V，它忘了充满 4.2 V 也不够 AMS1117 用。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`只看了平稳的时候，没看变化的时候。`}),` 水泵转起来 0.25 A，起动那一下 1.25 A；I²C 的电平对，上升的速度不对。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`只算了主角，没算配角。`}),` ESP32 睡觉只有 10 μA，旁边的稳压器却一直吃着 5 mA，是它的五百倍。`]}),`
`]}),`
`,(0,i.jsx)(a.p,{children:`改起来都不难，往往只是换一个零件。拿最要紧的稳压器试试：`}),`
`,(0,i.jsx)(r,{}),`
`,(0,i.jsx)(a.p,{children:`换掉稳压器，两条错的一起好了：3.3 V 稳了，续航从不到三周回到四个月。审图时先找这种「一处改、几处好」的地方。`}),`
`,(0,i.jsx)(a.h2,{children:`让 AI 帮你审，而不是替你定`}),`
`,(0,i.jsxs)(a.ul,{children:[`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`先把条件说全。`}),` 电池从几伏到几伏、最大电流多少、要撑多久、环境多热。你没写的，它会替你假设，而且不一定告诉你。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`要它写出算式和出处。`}),` 不接受「绰绰有余」「足够」这样的词。每个数要写怎么算的、手册里叫什么名目、在什么条件下。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`换一个问法再问一遍。`}),` 不问「这个方案对不对」，问「最坏情况下哪一处最先出问题」「每颗芯片的极限参数离用到的值还有多远」。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`数字自己抄回手册核对。`}),` AI 引用的手册页码和数值常常似是而非，它是按概率往下写的，没有查证这一步（Descent 有一节讲`,(0,i.jsx)(a.a,{href:`https://descent.linjiejim.com/learn/inference/hallucination`,children:`幻觉从哪来`}),`）。型号打开官网看一眼，花不了一分钟。`]}),`
`,(0,i.jsxs)(a.li,{children:[(0,i.jsx)(a.strong,{children:`先搭最没把握的那一块。`}),` 算不准的地方，用面包板和`,(0,i.jsx)(a.a,{href:`/learn/design/measurement`,children:`限流电源`}),`量一次，比争论快。`]}),`
`]}),`
`,(0,i.jsxs)(a.p,{children:[`同样的办法也能用来审软件方案，Headroom 里有一节`,(0,i.jsx)(a.a,{href:`https://headroom.linjiejim.com/learn/cases/review-ai-design`,children:`审一份 AI 给的架构`}),`。`]}),`
`,(0,i.jsx)(c,{title:`会伤人的部分别交给它定`,children:(0,i.jsx)(a.p,{children:`市电、锂电池充电、大电流电机这些地方，AI 的方案只能当草稿。隔离距离、保险丝、保护板按标准和手册来，拿不准就用认证过的成品模块。`})}),`
`,(0,i.jsx)(o,{question:`AI 说：「稳压器最大输出 800 mA，负载 300 mA，余量充足。」输入 12 V，输出 3.3 V，用的是线性稳压器。最该追问什么？`,options:[`发热多少瓦，芯片会升到多少度`,`这颗芯片是哪一年上市的`,`能不能换成 1 A 的`],answer:0,explain:`(12 − 3.3) × 0.3 = 2.6 W。小贴片封装热阻按 90 °C/W 算，要升温两百多度，早就热保护了。电流有余量，热没有。`,hints:[``,`哪年上市和能不能用没有关系。电流够了，还有什么会先到极限？`,`电流已经够用，换更大的，压在它身上的电压和热一点没少。`]}),`
`,(0,i.jsx)(o,{question:`方案里写：「电池电压低于 3.0 V 时单片机关掉水泵，保护电池。」分压和 ADC 都算对了，还漏了什么？`,options:[`ADC 的位数不够`,`单片机自己一直在耗电，关掉水泵以后电池照样会被慢慢放空`,`3.0 V 这个数太高了`],answer:1,explain:`关掉大头，剩下的静态电流还在流，放几周照样过放。要靠电池自带的保护板，或者让整个电路断电。这就是「没写的那一行」。`,hints:[`12 位的 ADC 分辨 0.1 V 绰绰有余。想想关掉水泵之后，板上还有谁在用电。`,``,`3.0 V 是常见的下限，不算高。问题出在关掉水泵之后。`]}),`
`,(0,i.jsx)(a.h2,{children:`学完之后`}),`
`,(0,i.jsx)(a.p,{children:`到这里，从电压、电流、电阻一路讲到了一块自己设计的板子，也有了核对别人方案的办法。接下来最有效的学法只有一种：动手做一个小项目。`}),`
`,(0,i.jsxs)(a.p,{children:[`就从`,(0,i.jsx)(a.a,{href:`/learn/design/design-flow`,children:`设计流程`}),`里的温湿度记录器开始，或者把上面这只浇花器改对。先用开发板和面包板搭出来，再画一块自己的板子，打样、焊接、调通。途中要算分压、选限流电阻、查色环，去`,(0,i.jsx)(a.a,{href:`/tools`,children:`工具箱`}),`；读别人的原理图遇到不认识的符号，翻`,(0,i.jsx)(a.a,{href:`/symbols`,children:`符号速查`}),`。想看真实的产品级电路怎么做，下一栏`,(0,i.jsx)(a.a,{href:`/learn/boards`,children:`拆板子`}),`等着你。`]}),`
`,(0,i.jsx)(a.h2,{children:`小结`}),`
`,(0,i.jsxs)(a.ul,{children:[`
`,(0,i.jsx)(a.li,{children:`AI 给的电路，型号和做法多半是对的，错在漏了前提：最坏值、变化的瞬间、旁边的配角。`}),`
`,(0,i.jsx)(a.li,{children:`先看电源：电压在整条放电曲线上够不够，最大电流给不给得起，睡着时谁还在耗。`}),`
`,(0,i.jsx)(a.li,{children:`每个数都要有条件：手册里的哪一行，在多少伏、多少度、多大电流下。`}),`
`,(0,i.jsx)(a.li,{children:`让 AI 写出算式、说出最坏情况，数字自己抄回手册核对。`}),`
`,(0,i.jsx)(a.li,{children:`没写出来的那一行最危险：保护、关断、发热、放久了会怎样。`}),`
`]})]})}function o(e={}){let{wrapper:n}={...t(),...e.components};return n?(0,i.jsx)(n,{...e,children:(0,i.jsx)(a,{...e})}):a(e)}function s(e,t){throw Error(`Expected `+(t?`component`:`object`)+" `"+e+"` to be defined: you likely forgot to import, pass, or provide it.")}export{o as default};