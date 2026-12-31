<script setup lang="ts">
// Decorative strokes in the scenario's map plane. Only the road overlay is navigational.
const chains=[
  [0,81,17,8,0.98],[131,134,10,9,.7],[230,245,9,-22,.93],[375,149,8,-7,.74],
  [589,37,6,58,.76],[581,138,6,68,.76],[619,195,4,43,.58],[759,-15,11,8,.77],
  [974,247,4,0,.7],[1036,320,5,-18,.65],[9,349,6,-22,.86],[170,365,11,-10,.82],
  [330,383,11,12,.61],[49,416,6,38,.84],[307,437,7,-6,.78],[254,478,5,11,.64],
  [61,549,10,23,.86],[183,564,8,20,.7],[310,634,5,-18,.8],[360,661,7,8,.7],
  [208,702,7,-11,.86],[426,730,6,-12,.57],[550,717,10,-4,.62],[816,701,6,-17,.77],
  [912,629,7,16,.6],[1020,638,5,-8,.7],[728,469,4,12,.5],[859,556,5,5,.63]
] as const;
const ranges=chains.map(([x,y,n,angle,size],j)=>({at:`translate(${x} ${y}) rotate(${angle}) scale(${size})`,
  peaks:Array.from({length:n},(_,i)=>`translate(${i*19} ${Math.sin(1.7*i+j)*9}) scale(${.65+((j+i*3)%7)/12}) rotate(${-angle})`)}));
const rivers=[
  'M-40 236 Q-15 258 57 251 T143 190 Q190 111 217 93 C299 29 358 52 394 98 S420 218 427 235 Q407 286 445 309 L517 290 Q568 294 638 303 T771 276 Q867 251 912 211 T1050 153',
  'M-42 457 Q28 440 81 506 T224 529 Q295 503 319 511 T373 503 Q402 500 425 539 T545 593 C604 629 666 538 739 535 S781 565 842 542 Q945 516 1018 507 T1233 461',
  'M232 394 Q285 389 321 427 T417 456 Q437 504 493 525 Q562 506 583 483 T656 513 Q690 558 739 535',
  'M19 476 Q77 468 92 507 T174 587 Q203 591 224 529',
  'M682 690 Q719 644 701 616 T692 553',
  'M840 678 Q858 662 889 612 T903 525',
  'M595 364 Q694 403 725 408 T849 426 Q884 456 938 461 T1139 432',
  'M251 654 Q315 714 436 696 Q490 700 508 731 T610 758 Q692 721 779 757 T871 799'
];
</script>
<template>
  <g class="landscape" pointer-events="none" aria-hidden="true">
    <defs>
      <linearGradient id="crag" x2="0" y2="1"><stop stop-color="#6c7961"/><stop offset="1" stop-color="#abac84" stop-opacity=".02"/></linearGradient>
      <g id="hill"><path d="M-26 12 -17 5 -12 -5 -6 -10 -1 -20 3 -17 9 -7 15 -4 19 4 29 10Z" fill="url(#crag)"/><path d="M-24 9 -16 4 -11 -6 -6 -10 -1 -20 3 -17 9 -7 14 -5 19 4 28 10 M-16 6 -5 -6 -1 -18 3 -6 14 4 M-10 8 -1 -9 7 2" fill="none" stroke="#364f46" stroke-linejoin="round" stroke-width="1.1"/></g>
      <pattern id="waves" width="22" height="13" patternUnits="userSpaceOnUse"><path d="M0 7Q6 1 11 7T22 7" fill="none" stroke="#f5edce" stroke-opacity=".55"/></pattern>
      <path id="shore" d="M1600 -120H1203L1183 12 1205 69 1144 94 1092 132 1064 107 1035 98 1010 126 975 130 1004 161 1073 169 1110 162 1164 204 1113 254 1136 290 1116 343 1156 383 1175 444 1171 479 1202 520 1167 550 1161 607 1121 663
        Q1103 685 1081 692L1086 697 1060 710 1040 730Q1021 726 1005 740L996 738 965 747
        910 810Q893 808 871 798L864 790 818 815 707 795Q694 810 677 811L681 820 666 827
        Q662 835 666 838L646 839 645 831Q643 822 629 824L610 819 552 810 444 827 345 892
        Q333 913 352 938T364 980L356 985Q359 1005 340 1020T311 1066L303 1140H1600Z"/>
      <linearGradient id="island-wash" x1="0" y1=".25" x2="1" y2=".65">
        <stop stop-color="#f4e7c4"/><stop offset=".55" stop-color="#ded9ad"/><stop offset="1" stop-color="#b3bc94"/>
      </linearGradient>
      <path id="taiwan-coast" d="M1187 658Q1191 663 1197 663L1196 667 1203 668Q1195 676 1198 683L1200 686
        C1192 696 1194 709 1188 718L1187 728Q1184 736 1178 742L1176 749Q1167 754 1167 769
        L1163 775 1164 782 1160 784Q1158 778 1155 774L1155 768 1144 758 1145 755 1139 752
        Q1142 747 1138 743L1141 738 1138 731 1142 727Q1139 719 1144 713L1150 706
        Q1156 693 1163 687L1166 676 1177 667Q1184 666 1187 658Z"/>
      <path id="hainan-coast" d="M648 855Q655 857 660 853L666 856 670 852 675 854 685 851
        Q686 858 694 861L693 867 687 869Q685 881 676 887L678 890 670 897 669 902
        Q657 903 652 910L647 909 641 915 635 912 628 916Q625 911 615 911L615 907
        Q604 903 602 896L605 891 601 887Q605 881 612 880L611 875 620 870 622 865 630 867Q637 858 648 855Z"/>
    </defs>
    <g opacity=".52"><g v-for="(r,j) in ranges" :key="j" :transform="r.at"><use v-for="(p,i) in r.peaks" :key="i" href="#hill" :transform="p"/></g></g>
    <g v-for="(d,i) in rivers" :key="i" fill="none" stroke-linecap="round">
      <path :d="d" stroke="#eae1bf" :stroke-width="i<2?10:5"/>
      <path :d="d" stroke="#79a49e" :stroke-width="i<2?6:3.2"/>
      <path :d="d" stroke="#c7dfce" stroke-width="1"/>
    </g>
    <g fill="#83aaa3" stroke="#d5d4b0" stroke-width="2"><path d="M626 586q2-31 22-16t22-6q12 25-10 39t-34-17"/><path d="M874 577q25-28 12-41t28-5l-3 31-21 19Z"/></g>
    <use href="#shore" fill="#a9c5b9" stroke="#668f82" stroke-width="2"/><use href="#shore" fill="url(#waves)"/>
    <g fill="#2a675f" opacity=".87" font-size="15" letter-spacing="4"><text x="307" y="46">黄 河</text><text x="292" y="539">长 江</text><text x="347" y="425">汉 水</text><text x="1195" y="367" writing-mode="tb">东 海</text><text x="970" y="876">南 海</text></g>

    <!-- 山水示意：浅滩先于墨岸，细引线只指向放大的小岛礁。 -->
    <g class="islands" stroke-linecap="round" stroke-linejoin="round">
      <g data-island="taiwan">
        <use href="#taiwan-coast" class="shallows"/>
        <use href="#taiwan-coast" class="coast"/>
        <path class="foam" d="M1154 685Q1130 716 1132 737M1168 781Q1169 766 1180 754M1194 723Q1202 696 1204 694"/>
        <path fill="url(#crag)" d="M1146 738L1156 713 1160 711 1168 691 1172 689 1184 672 1182 687 1188 696 1180 713 1182 721 1170 739 1160 764 1158 743Z"/>
        <path class="ridge" d="M1150 731L1159 717 1164 715 1170 699 1174 696 1183 676 1182 690 1187 696
          M1152 745L1160 736 1168 719 1172 716 1178 700 1180 713 1184 716
          M1160 759L1165 740 1171 735 1175 720 1178 728"/>
        <path class="hatch" d="M1164 703L1173 689M1171 712L1178 691 1179 696M1162 730L1169 711M1155 731L1160 723
          M1170 728L1177 707M1161 745L1170 725M1165 752L1172 739M1159 750L1156 741"/>
        <text x="1212" y="709" writing-mode="vertical-rl">台湾</text>
      </g>
      <g data-island="diaoyu">
        <path class="foam" d="M1234 642Q1240 635 1253 635M1237 649Q1248 653 1261 646M1267 642L1276 640"/>
        <path class="islet" d="M1238 644L1243 641 1246 637 1250 640 1254 639 1259 643 1252 645 1249 644 1244 647Z
          M1263 636L1267 633 1271 636 1266 638Z M1276 631L1279 629 1282 631 1278 633Z"/>
        <path class="ridge" d="M1243 644L1247 640 1250 642 1255 642"/>
        <path class="leader" d="M1246 633L1255 616H1272"/>
        <text x="1272" y="610" text-anchor="middle">钓鱼岛</text>
      </g>
      <g data-island="hainan">
        <use href="#hainan-coast" class="shallows"/>
        <use href="#hainan-coast" class="coast"/>
        <path class="foam" d="M594 884Q596 875 604 873M605 909Q616 921 632 922M675 905Q696 886 697 873"/>
        <path fill="url(#crag)" d="M610 895L623 878 631 882 641 868 649 879 658 875 665 881 676 870 679 881 668 893 646 902 626 900Z"/>
        <path class="ridge" d="M613 892L623 879 630 886 634 881 641 870 647 879 651 881
          M623 898L636 889 641 882 645 886 655 875 658 883 665 890 670 890
          M639 900L648 895 654 885 659 891 664 893M665 882L675 872 678 878"/>
        <path class="hatch" d="M619 892L624 884 627 888M636 884L641 875 642 880M630 897L639 891 641 887
          M645 892L654 880M651 895L655 890 660 895M662 885L667 888M669 883L674 877"/>
        <text x="708" y="888">海南</text>
      </g>
      <g data-island="nansha">
        <!-- 断续的礁盘、泻湖和沙洲；水面在各礁之间贯通。 -->
        <g class="reef">
          <path d="M815 936Q824 925 843 928L836 933 830 932 822 938Z"/>
          <path d="M750 968Q761 955 778 960L772 964 761 964Q758 972 750 968Z"/>
          <path d="M870 964Q878 949 890 953L884 959 883 964 876 968Z"/>
          <path d="M799 991Q804 979 820 979L831 984 823 988 813 986 805 992Z"/>
          <path d="M716 1012Q721 1004 731 1004L736 1008 726 1009 721 1015Z"/>
          <path d="M854 1024Q858 1011 875 1010L870 1016 863 1017 861 1022Z"/>
        </g>
        <path class="islet" d="M820 934L827 929 834 930 829 933Z M849 925L853 923 856 925 851 927Z
          M755 966L760 961 770 961 764 964Z M782 953L786 950 791 952 785 955Z
          M874 963L879 955 885 954 881 959 880 963Z M898 951L903 949 906 951 901 953Z
          M804 988L809 982 818 981 814 984Z M825 994L830 992 834 995 828 996Z
          M720 1011L724 1006 730 1006 727 1009Z M747 1017L752 1014 757 1016 751 1019Z
          M857 1021L863 1014 870 1013 865 1016 862 1020Z M887 1008L890 1005 895 1007 891 1010Z"/>
        <path class="foam" d="M813 941Q825 944 837 937M753 974Q764 976 774 968M866 968Q872 977 886 969
          M793 995Q800 1001 816 993M719 1020Q727 1022 733 1015M863 1027Q875 1024 878 1016"/>
        <path class="leader" d="M892 969L911 984H924"/>
        <text x="932" y="990">南沙群岛</text>
      </g>
    </g>
  </g>
</template>
<style scoped>
.landscape {font-family:var(--brush); font-weight:bold}
.islands text {font-size:19px;letter-spacing:3px;fill:#264e44;stroke:#e4ebd1;stroke-width:3px;paint-order:stroke}
.shallows {fill:none;stroke:#dae6c9;stroke-width:8;opacity:.82}
.coast {fill:url(#island-wash);stroke:#45695a;stroke-width:1.8}
.foam {fill:none;stroke:#f6eed3;stroke-width:1.4}
.ridge,.hatch {fill:none;stroke:#39584a;stroke-width:1.35}
.hatch {stroke-width:.9;opacity:.75}
.reef {fill:#8fb6a6;stroke:#e0e8cb;stroke-width:3}
.islet {fill:#efe0b5;stroke:#416357;stroke-width:1.35}
.leader {fill:none;stroke:#375f55;stroke-width:1.1}
</style>
