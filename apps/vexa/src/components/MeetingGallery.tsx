import React from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChartUpIcon, DocPenIcon, MegaphoneIcon, RobotIcon, UsersIcon } from './Icons';
import { C } from '../theme';

export type Person = { id: string; name: string; role: string; desk?: string };
export const coreParticipants: Person[] = [
  { id: 'vexa', name: 'Vexa', role: 'Meeting host', desk: 'host' },
  { id: 'sales', name: 'Sales Team', role: 'Leads & outreach', desk: 'sales' },
  { id: 'ads', name: 'Ads Experts', role: 'Campaign performance', desk: 'ads' },
  { id: 'content', name: 'Content Team', role: 'Creative direction', desk: 'content' },
  { id: 'research', name: 'Research Team', role: 'Market research', desk: 'research' },
];
const themes = {
  sales: { bg:'#162837', ink:'#95CFFF', Icon:ChartUpIcon },
  ads: { bg:'#332319', ink:'#FFB579', Icon:MegaphoneIcon },
  content: { bg:'#2B2039', ink:'#D1ACFF', Icon:DocPenIcon },
  research: { bg:'#10302E', ink:'#6DE2C7', Icon:RobotIcon },
  host: { bg:'#1C2B17', ink:C.lime, Icon:UsersIcon },
};

export default function MeetingGallery({ people, target, thinking, speaking, busy, archived, connected, onChoose }: {
  people:Person[]; target:string; thinking:string | null; speaking:string | null;
  busy:boolean; archived:boolean; connected:boolean; onChoose:(person:Person)=>void;
}) {
  return <View style={st.grid}>{people.map(p=>{
    const desk=p.desk ?? p.id;
    const host=p.id==='vexa';
    const theme=themes[desk as keyof typeof themes] ?? themes.content;
    const selected=p.id===target;
    const responding=thinking===p.id, talking=speaking===p.id;
    const state=talking?'Speaking':responding?'Preparing reply':selected?'Selected':p.role;
    return <Pressable accessibilityRole="button" accessibilityLabel={'Talk to '+p.name}
      accessibilityHint="Ask for a work update and direct follow-up questions here"
      accessibilityState={{selected,disabled:archived || busy}} disabled={archived || busy}
      testID={'meeting-seat-'+p.id} key={p.id} onPress={()=>onChoose(p)}
      style={({pressed})=>[st.tile,host && st.host,{backgroundColor:theme.bg,borderColor:talking || selected || responding?theme.ink:'transparent'},pressed && {opacity:0.8}]}>
      <View style={[st.avatar,{backgroundColor:theme.ink+'18'}]}>
        {host ? <Image source={require('../../assets/vexa.png')} style={st.portrait} /> :
          <theme.Icon size={25} color={theme.ink} />}
      </View>
      <View style={st.details}>
        <Text numberOfLines={2} style={st.name}>{p.name}</Text>
        <View style={st.status}>{responding && !talking && <ActivityIndicator size="small" color={theme.ink} />}
          {talking && <View style={[st.dot,{backgroundColor:theme.ink}]} />}
          <Text numberOfLines={1} style={[st.role,(selected||responding||talking) && {color:theme.ink}]}>{host && !connected && !archived && !selected ? 'Meeting host' : state}</Text>
        </View>
      </View>
    </Pressable>;
  })}</View>;
}
const st=StyleSheet.create({
  grid:{ flexDirection:'row',flexWrap:'wrap',gap:8,marginBottom:12 },
  tile:{flexGrow:1,flexBasis:'46%',maxWidth:'50%',minHeight:100,padding:12,gap:8,borderRadius:15,borderWidth:2,justifyContent:'space-between'},
  host:{flexBasis:'100%',maxWidth:'100%',minHeight:70,flexDirection:'row',justifyContent:'flex-start',alignItems:'center',gap:12},
  avatar:{width:40,height:40,borderRadius:20,alignItems:'center',justifyContent:'center',overflow:'hidden'},
  portrait:{width:40,height:40,resizeMode:'cover'}, details:{flexShrink:1},
  name:{fontSize:15,fontWeight:'700',color:'#F5F7F4'},role:{fontSize:12,color:'#C4CEC9',flexShrink:1},
  status:{flexDirection:'row',gap:5,alignItems:'center',marginTop:2},dot:{width:7,height:7,borderRadius:4},
});
