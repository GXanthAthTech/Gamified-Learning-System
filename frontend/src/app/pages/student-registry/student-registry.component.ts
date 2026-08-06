import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { StudentRecord } from '../../models/teacher.model';
import { ProfileService } from '../../services/profile.service';
import { TeacherService } from '../../services/teacher.service';
@Component({ selector:'app-student-registry', standalone:true, imports:[CommonModule,FormsModule,RouterLink], templateUrl:'./student-registry.component.html', styleUrl:'./student-registry.component.css' })
export class StudentRegistryComponent implements OnInit {
 private readonly teacher=inject(TeacherService); readonly profileService=inject(ProfileService); readonly students=signal<StudentRecord[]>([]); readonly loading=signal(false); readonly message=signal('');
 search=''; minLevel=0; sort='name'; direction:'asc'|'desc'='asc'; ngOnInit(){this.load();}
 load(){this.loading.set(true);this.teacher.getStudents({search:this.search,minLevel:this.minLevel,sort:this.sort,direction:this.direction}).subscribe({next:r=>{this.students.set(r.students);this.loading.set(false)},error:e=>{this.message.set(e.error?.message||'Students could not be loaded.');this.loading.set(false)}})}
}
